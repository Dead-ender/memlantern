import { afterAll, afterEach, beforeEach, describe, expect, test } from "vitest";
import { StoreError, safeMessage } from "../../src/errors.ts";
import { connectPostgres, type Database } from "../../src/store/postgres/database.ts";
import { PostgresStore } from "../../src/store/postgres/store.ts";
import type { NewFact } from "../../src/store/types.ts";
import { fakeEmbedder } from "../fakes.ts";
import { META, storeContract } from "./contract.ts";
import { servePglite, startPglite, testServer } from "./pglite.ts";

const { lite, connect: direct } = await startPglite();
const server = await servePglite(lite);
afterAll(async () => {
  await server.stop();
  await lite.close();
});
/** Through the network and the real driver. */
const address = `postgres://postgres:s3cretWord@${server.getServerConn()}/postgres`;
const outside = testServer();

const seen = new Set<string>();
const recorded = async (): Promise<Database> => {
  const db = await direct();
  const watch = <T extends Pick<Database, "query">>(sql: T): T => ({
    ...sql,
    query: (text: string, values?: unknown[]) => {
      seen.add(text);
      return sql.query(text, values);
    },
  });
  return { ...watch(db), transaction: (work) => db.transaction((sql) => work(watch(sql))) };
};
const wipe = async (connect: () => Promise<Database>) => {
  const db = await connect();
  await db.exec("drop schema if exists memlantern cascade");
  await db.close();
};
const places: [string, () => Promise<Database>][] = [
  ["postgres in this process", recorded],
  ["postgres through the driver", () => connectPostgres(address)],
  ...(outside
    ? [["postgres server", () => connectPostgres(outside)] as [string, () => Promise<Database>]]
    : []),
];
for (const [name, connect] of places) {
  storeContract(
    name,
    () => new PostgresStore(connect),
    () => wipe(connect),
  );
}
if (!outside)
  describe.skip("postgres server: set MEMLANTERN_TEST_PG_URL to test one", () => undefined);

test("every statement on user data filters by owner and namespace, or by a row already checked", () => {
  const data = [...seen].filter((sql) =>
    /memlantern\.(?:facts|links|messages|batches|fact_sources)/.test(sql),
  );
  expect(data.length).toBeGreaterThan(20);
  expect(data.filter((sql) => !(/\bowner\b/.test(sql) && /\bnamespace\b/.test(sql)))).toEqual([]);
});

describe("postgres", () => {
  const connect = () => connectPostgres(address);
  const mina = { owner: "mina", namespace: "home" };
  const embedder = fakeEmbedder();
  let store: PostgresStore;
  beforeEach(async () => {
    store = new PostgresStore(connect);
    await store.open(META);
  });
  afterEach(async () => {
    await store.close();
    await wipe(connect);
  });
  const vec = async (text: string) => (await embedder.embed([text], "document"))[0] as Float32Array;
  const note = (body: string, extra: Partial<NewFact> = {}): NewFact => ({
    subject: "note",
    body,
    kind: "attribute",
    origin: "stated",
    ...extra,
  });
  const add = async (body: string, extra: Partial<NewFact> = {}) =>
    store.addFact(mina, note(body, extra), await vec(body));

  test("leaves the rest of the database alone", async () => {
    await lite.exec(
      "create table if not exists public.facts (mine text); insert into public.facts values ('x')",
    );
    await add("lives in Pune");
    await store.purge(mina);
    const { rows } = await lite.query("select mine from public.facts");
    expect(rows).toEqual([{ mine: "x" }]);
    const { rows: tables } = await lite.query(
      "select tablename from pg_tables where schemaname = 'public' order by 1",
    );
    expect(tables).toEqual([{ tablename: "facts" }]);
    await lite.exec("drop table public.facts");
  });

  test("a correction that fails after its first step is undone completely", async () => {
    const old = await add("lives in Jaipur");
    await lite.exec(`create function public.boom() returns trigger language plpgsql as
      $$ begin if new.body = 'boom' then raise exception 'boom'; end if; return new; end $$;
      create trigger boom before insert on memlantern.facts for each row execute function public.boom()`);
    await expect(store.replaceFact(mina, old.id, note("boom"), await vec("boom"))).rejects.toThrow(
      "boom",
    );
    expect((await store.facts(mina, [old.id])).map((f) => f.state)).toEqual(["current"]);
    await lite.exec("drop function public.boom cascade");
  });

  test("several stores learn and correct at the same time without doubles", async () => {
    const others = Array.from({ length: 3 }, () => new PostgresStore(connect));
    await Promise.all(others.map((other) => other.open(META)));
    const all = [store, ...others];
    const v = await vec("tea");
    const added = await Promise.all(all.map((s) => s.addFactOnce(mina, note("likes tea"), v)));
    expect(added.filter((r) => !r.duplicate)).toHaveLength(1);
    const old = added[0]?.fact.id ?? "";
    const results = await Promise.allSettled(
      all.map((s, i) => s.replaceFact(mina, old, note(`likes coffee ${i}`), v)),
    );
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    await Promise.all(others.map((other) => other.close()));
  });

  test("programs that open an empty database together make the tables once", async () => {
    await store.close();
    await wipe(connect);
    const all = Array.from({ length: 4 }, () => new PostgresStore(connect));
    await Promise.all(all.map((s) => s.open(META)));
    await all[0]?.addFact(mina, note("x"), await vec("x"));
    expect(await all[3]?.exportAll(mina)).toHaveLength(1);
    await Promise.all(all.map((s) => s.close()));
  });

  test("very long words, and text that looks like a search command, are stored and found", async () => {
    const long = "東".repeat(3000);
    const odd = `it's "x":* <-> a & !b \\ | ('); drop table memlantern.facts; -- $1`;
    const [a, b] = [await add(long), await add(odd)];
    const find = async (q: string) => (await store.keyword(mina, q, 5)).map((r) => r.id);
    expect(await find(long)).toEqual([a.id]);
    expect(await find(odd)).toEqual([b.id]);
    for (const q of ["'", ":*", "\\", "<->", "()", "!", "\u0000"])
      expect(await find(q)).toEqual([]);
    await store.addMessages(mina, [{ role: "user", text: long }], "b");
    expect(await store.searchMessages(mina, long, 5)).toHaveLength(1);
  });

  test("work that fails is undone, also when Postgres itself had no error", async () => {
    const db = await connect();
    await db.exec("create table public.scratch (a int)");
    const work = db.transaction(async (sql) => {
      await sql.query("insert into public.scratch values (1)");
      throw new Error("changed my mind");
    });
    await expect(work).rejects.toThrow("changed my mind");
    expect((await db.query("select * from public.scratch")).rows).toEqual([]);
    await db.exec("drop table public.scratch");
    await db.close();
  });

  test("purge leaves nothing of the deleted rows in the tables", async () => {
    const size = async () => {
      const { rows } = await lite.query<{ size: number }>(
        "select pg_relation_size('memlantern.facts') as size",
      );
      return Number(rows[0]?.size);
    };
    await add("stays");
    const small = await size();
    for (let i = 0; i < 60; i++) await add(`secret plan number ${i} ${"x".repeat(200)}`);
    for (const fact of await store.exportAll(mina))
      if (fact.body !== "stays") await store.forgetFact(mina, fact.id, "asked");
    expect(await size()).toBeGreaterThan(small);
    expect(await store.purge(mina)).toBe(60);
    expect(await size()).toBe(small);
  });

  test("searching does not slow down with the square of the number of facts", async () => {
    const v = await vec("x");
    const fill = async (scope: { owner: string; namespace: string }, n: number) => {
      for (let i = 0; i < n; i++)
        await store.addFact(scope, note(`likes thing ${i} in place ${i % 7}`), v);
      const started = performance.now();
      for (let i = 0; i < 5; i++) await store.keyword(scope, "which thing in place 3", 50);
      return performance.now() - started;
    };
    const small = await fill({ owner: "a", namespace: "small" }, 100);
    const large = await fill({ owner: "a", namespace: "large" }, 1500);
    // 15 times the facts may take 15 times as long, but not 225 times.
    expect(large).toBeLessThan(Math.max(small, 2) * 60);
  }, 20_000);

  test("a database from a newer version, or without a memory, is refused and not changed", async () => {
    await lite.exec("update memlantern.meta set value = '999' where key = 'version'");
    await expect(new PostgresStore(connect).open(META)).rejects.toThrow(/newer version/);
    await store.close();
    await wipe(connect);
    await expect(new PostgresStore(connect).open()).rejects.toThrow(/no memory yet/);
    const { rows } = await lite.query("select 1 from pg_namespace where nspname = 'memlantern'");
    expect(rows).toEqual([]);
  });

  test("a database from an earlier version is brought up to date and keeps everything", async () => {
    const tea = await add("likes tea");
    await store.addMessages(mina, [{ role: "user", text: "tea please" }], "b");
    await store.close();
    await lite.exec(`alter table memlantern.messages drop column quiet, drop column day;
      update memlantern.meta set value = '1' where key = 'version'`);
    store = new PostgresStore(connect);
    await store.open(META);
    expect((await store.exportAll(mina)).map((f) => f.id)).toEqual([tea.id]);
    expect((await store.searchMessages(mina, "tea", 5)).map((m) => m.text)).toEqual(["tea please"]);
  });

  test("a database without pgvector says what to do", async () => {
    await store.close();
    await wipe(connect);
    const db = await direct();
    const without = async (): Promise<Database> => ({
      ...db,
      transaction: (work) =>
        db.transaction((sql) =>
          work({
            query: (text, values) =>
              text.includes("pg_extension")
                ? Promise.resolve({ rows: [], count: 0 })
                : sql.query(text, values),
            exec: async (text) => {
              if (text.includes("create extension")) throw new Error("permission denied");
              return sql.exec(text);
            },
          }),
        ),
    });
    await expect(new PostgresStore(without).open(META)).rejects.toThrow(/pgvector/);
  });

  test("a connection that is lost between two steps of a change does not stop the program", async () => {
    const own = await servePglite(lite);
    const db = await connectPostgres(`postgres://postgres:x@${own.getServerConn()}/postgres`);
    const work = db.transaction(async (sql) => {
      await sql.query("select 1");
      await own.stop();
      await new Promise((done) => setTimeout(done, 100));
      await sql.query("select 2");
    });
    expect(safeMessage(await work.catch((e) => e))).toMatch(/Postgres server cannot be reached/);
    await db.close();
  });

  test("a lost connection fails one call, and the next one works again", async () => {
    await add("lives in Pune");
    const first = await servePglite(lite);
    const port = Number(first.getServerConn().split(":").at(-1));
    const url = `postgres://postgres:s3cretWord@127.0.0.1:${port}/postgres`;
    const far = new PostgresStore(() => connectPostgres(url));
    await far.open(META);
    expect(await far.exportAll(mina)).toHaveLength(1);
    await first.stop();
    for (const work of [() => far.exportAll(mina), () => far.forgetFact(mina, "x", "asked")]) {
      const error = await work().catch((e) => e);
      expect(safeMessage(error)).toMatch(/Postgres server cannot be reached/);
      expect(safeMessage(error)).not.toContain("s3cretWord");
    }
    const second = await servePglite(lite, port);
    expect(await far.exportAll(mina)).toHaveLength(1);
    await far.close();
    await second.stop();
  });
});

test("problems with the address are explained without the password", async () => {
  const messages = [];
  for (const url of [
    "postgres://me:s3cretWord@127.0.0.1:1/x",
    "postgres://me:s3cretWord@nowhere.invalid/x",
    "postgres://me:s3cretWord@127.0.0.1:notaport/x",
    "s3cretWord",
  ]) {
    const error = await new PostgresStore(() => connectPostgres(url)).open(META).catch((e) => e);
    expect(error, url).toBeInstanceOf(StoreError);
    messages.push(error.message);
  }
  expect(messages.join("\n")).not.toContain("s3cretWord");
  expect(messages[0]).toMatch(/cannot be reached \(ECONNREFUSED\)/);
});

test("the tests refuse a database that could hold a real memory", () => {
  expect(() => testServer("postgres://me:x@localhost/memories")).toThrow(/test/);
  expect(testServer("postgres://me:x@localhost/recall_test")).toContain("recall_test");
  expect(testServer("")).toBeUndefined();
});

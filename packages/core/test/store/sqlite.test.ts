import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import * as sqliteVec from "sqlite-vec";
import { afterAll, afterEach, beforeEach, expect, test } from "vitest";
import { StoreError, safeMessage } from "../../src/errors.ts";
import { LlmState } from "../../src/llm/state.ts";
import { SqliteStore } from "../../src/store/sqlite/store.ts";
import { enableWal } from "../../src/store/sqlite/wal.ts";
import { fakeEmbedder } from "../fakes.ts";
import { META, storeContract } from "./contract.ts";

// Record every statement the contract suite runs, to prove none forgets the scope.
const seen = new Set<string>();
const original = DatabaseSync.prototype.prepare;
DatabaseSync.prototype.prepare = function (this: DatabaseSync, sql: string, ...rest: []) {
  seen.add(sql);
  return original.call(this, sql, ...rest);
} as typeof original;
afterAll(() => {
  DatabaseSync.prototype.prepare = original;
});

let dir = mkdtempSync(join(tmpdir(), "store-"));
storeContract(
  "sqlite",
  () => new SqliteStore(join(dir, "nested", "memory.db")),
  () => {
    rmSync(dir, { recursive: true, force: true });
    dir = mkdtempSync(join(tmpdir(), "store-"));
  },
);

test("every statement on user data filters by owner and namespace, or by a row already checked", () => {
  const data = [...seen].filter((sql) =>
    /\b(facts|links|messages|batches|fact_sources|vectors|message_vectors)\b/.test(sql),
  );
  expect(data.length).toBeGreaterThan(15);
  const unsafe = data.filter((sql) => {
    const scoped = /\bowner\b/.test(sql) && /\bnamespace\b/.test(sql);
    const partitioned = /\bscope\b/.test(sql);
    const byRow =
      /\bwhere (?:num|fact_num) = \?/.test(sql) || /^\s*insert into fact_sources/.test(sql);
    return !scoped && !partitioned && !byRow;
  });
  expect(unsafe).toEqual([]);
});

test("a lookup that starts from a list never reads the whole memory", async () => {
  const path = join(dir, "plans.db");
  const empty = new SqliteStore(path);
  await empty.open(META);
  await empty.close();
  const db = new DatabaseSync(path, { allowExtension: true });
  sqliteVec.load(db);
  const lookups = [...seen].filter((sql) => /^\s*select\b.*\bfrom json_each\(\?\)/s.test(sql));
  expect(lookups.length).toBeGreaterThan(4);
  const whole = lookups.filter((sql) =>
    original
      .call(db, `explain query plan ${sql}`)
      .all()
      .some(({ detail }) =>
        /^SCAN (?!.*VIRTUAL TABLE)|\(owner=\? AND namespace=\?\)$/.test(String(detail)),
      ),
  );
  db.close();
  expect(whole).toEqual([]);
});

const mina = { owner: "mina", namespace: "home" };
const embedder = fakeEmbedder();
let file: string;
let store: SqliteStore;
beforeEach(async () => {
  file = join(dir, "own.db");
  store = new SqliteStore(file);
  await store.open(META);
});
afterEach(async () => {
  await store.close();
  rmSync(file, { force: true });
});
const add = async (body: string, sources: string[] = []) => {
  const [v] = await embedder.embed([body], "document");
  return store.addFact(
    mina,
    { subject: "note", body, kind: "attribute", origin: "stated", sources },
    v as Float32Array,
  );
};

test("purged text is gone from the raw files", async () => {
  const word = "Quixotropolis";
  const [m] = await store.addMessages(mina, [{ role: "user", text: `I live in ${word}` }], "b");
  const a = await add(`lives in ${word}`, [m?.id ?? ""]);
  for (let i = 0; i < 50; i++) await add(`filler number ${i}`);
  await store.forgetFact(mina, a.id, "asked");
  await store.purge(mina);
  await store.close();
  const raw = readdirSync(dir)
    .filter((name) => name.startsWith("own.db"))
    .map((name) => readFileSync(join(dir, name)).toString("latin1").toLowerCase())
    .join("");
  expect(raw).toContain("filler number 7");
  expect(raw).not.toContain(word.toLowerCase());
  // The word index stores stems and shares prefixes, so look for the middle of the word.
  expect(raw).not.toContain("xotropoli");
  store = new SqliteStore(file);
  await store.open(META);
});

test("a correction that fails after its first step is undone completely", async () => {
  const old = await add("lives in Jaipur");
  const side = new DatabaseSync(file);
  side.exec(`create trigger boom before insert on facts when new.body = 'boom'
    begin select raise(abort, 'boom'); end`);
  side.close();
  const [v] = await embedder.embed(["boom"], "document");
  const next = { subject: "note", body: "boom", kind: "attribute", origin: "stated" } as const;
  await expect(store.replaceFact(mina, old.id, next, v as Float32Array)).rejects.toThrow("boom");
  expect((await store.facts(mina, [old.id])).map((f) => f.state)).toEqual(["current"]);
  expect((await store.nearest(mina, v as Float32Array, 5)).map((r) => r.id)).toEqual([old.id]);
});

test("only this user can read the database", () => {
  expect(statSync(file).mode & 0o077).toBe(0);
});

test("a database from a newer version is refused", async () => {
  await store.close();
  const db = new DatabaseSync(file);
  db.exec("pragma user_version = 999");
  db.close();
  store = new SqliteStore(file);
  await expect(store.open(META)).rejects.toThrow(/newer version/);
  const back = new DatabaseSync(file);
  back.exec("pragma user_version = 3");
  back.close();
});

test("a database from before the quotes is brought up to date and keeps everything", async () => {
  const tea = await add("likes tea");
  await store.addMessages(mina, [{ role: "user", text: "tea please" }], "b");
  await store.close();
  const db = new DatabaseSync(file, { allowExtension: true });
  sqliteVec.load(db);
  db.exec(
    `drop table message_vectors; alter table messages drop column quiet;
     alter table messages drop column day; pragma user_version = 1`,
  );
  db.close();
  store = new SqliteStore(file);
  await store.open(META);
  expect((await store.exportAll(mina)).map((f) => f.id)).toContain(tea.id);
  const [found] = await store.messagesByWords(mina, "tea", 5);
  expect((await store.quotes(mina, [found?.id ?? ""])).map((q) => q.message.text)).toEqual([
    "tea please",
  ]);
  const [v] = await embedder.embed(["tea please"], "document");
  expect(await store.messagesByMeaning(mina, v as Float32Array, 5)).toEqual([]);
  await store.indexMessages(mina, [found?.id ?? ""], [v as Float32Array]);
  expect(await store.messagesByMeaning(mina, v as Float32Array, 5)).toHaveLength(1);
});

test("purge also removes the vectors of the messages from the disk", async () => {
  const [v] = await embedder.embed(["a very odd vector"], "document");
  const vector = Float32Array.from(v as Float32Array, (x, i) => x + (i + 1) / 777);
  const [m] = await store.addMessages(mina, [{ role: "user", text: "odd" }], "b");
  await store.indexMessages(mina, [m?.id ?? ""], [vector]);
  const old = await store.addFact(
    mina,
    {
      subject: "user",
      body: "is odd",
      kind: "attribute",
      origin: "stated",
      sources: [m?.id ?? ""],
    },
    v as Float32Array,
  );
  const onDisk = () => readFileSync(file).includes(Buffer.from(vector.buffer));
  await store.forgetFact(mina, old.id, "asked");
  await store.close();
  expect(onDisk()).toBe(true);
  await store.open(META);
  await store.purge(mina);
  expect(await store.messagesByMeaning(mina, vector, 5)).toEqual([]);
  expect(onDisk()).toBe(false);
});

test("two connections can write at the same time, and only one correction wins", async () => {
  const other = new SqliteStore(file);
  await other.open(META);
  const old = await add("lives in Jaipur");
  const [v] = await embedder.embed(["x"], "document");
  const next = { subject: "note", body: "x", kind: "attribute", origin: "stated" } as const;
  const results = await Promise.allSettled(
    [store, other].map((s) => s.replaceFact(mina, old.id, next, v as Float32Array)),
  );
  expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
  await other.close();
});

test("a purge blocked by another program says so, and running it again finishes the job", async () => {
  await store.close();
  store = new SqliteStore(file, Date.now, 50);
  await store.open(META);
  const a = await add("lives in Quixotropolis");
  await store.forgetFact(mina, a.id, "asked");
  const reader = new DatabaseSync(file);
  reader.exec("begin");
  reader.prepare("select count(*) from facts").get();
  await expect(store.purge(mina)).rejects.toThrow(/again/);
  reader.exec("commit");
  reader.close();
  await store.purge(mina);
  const raw = readdirSync(dir)
    .filter((name) => name.startsWith("own.db"))
    .map((name) => readFileSync(join(dir, name)).toString("latin1"))
    .join("");
  expect(raw).not.toContain("Quixotropolis");
});

/** Another program that is just creating the file and keeps it locked for a moment. */
async function lockedElsewhere(path: string): Promise<void> {
  const script = `const { DatabaseSync } = require("node:sqlite");
    const db = new DatabaseSync(process.argv[1]);
    db.exec("begin exclusive; create table if not exists other (a)");
    console.log("locked");
    setTimeout(() => { db.exec("commit"); db.close(); }, 300);`;
  const child = spawn(process.execPath, ["--no-warnings", "-e", script, path]);
  await once(child.stdout, "data");
}

test("opening waits while another program is creating the same file", async () => {
  const path = join(dir, "busy.db");
  await lockedElsewhere(path);
  const waiting = new SqliteStore(path);
  await waiting.open(META);
  await waiting.close();

  await lockedElsewhere(join(dir, "llm.db"));
  new LlmState(dir).close();
});

test("opening gives up with a clear error if the file stays locked", async () => {
  const path = join(dir, "stuck.db");
  await lockedElsewhere(path);
  await expect(new SqliteStore(path, Date.now, 50).open(META)).rejects.toThrow(/another program/i);
});

test("switching to write-ahead logging is tried again when SQLite reports a lock at once", () => {
  let calls = 0;
  const flaky = {
    exec: () => {
      if (++calls < 4) throw new Error("database is locked");
    },
  };
  enableWal(flaky as unknown as DatabaseSync, 5000);
  expect(calls).toBe(4);
  const broken = {
    exec: () => {
      throw new Error("disk I/O error");
    },
  };
  expect(() => enableWal(broken as unknown as DatabaseSync, 5000)).toThrow("disk I/O error");
});

test("a file that cannot be used gives an error that names it and the reason", async () => {
  const junk = join(dir, "junk.db");
  writeFileSync(junk, "this is not a database ".repeat(100));
  await expect(new SqliteStore(junk).open(META)).rejects.toThrow(StoreError);
  await expect(new SqliteStore(junk).open(META)).rejects.toThrow(/junk\.db.*not a database/);
  await expect(new SqliteStore(join(junk, "x.db")).open(META)).rejects.toThrow(StoreError);
});

test("database problems are described without what the user wrote", () => {
  const sqlite = (errcode: number) =>
    Object.assign(new Error("private words"), { code: "ERR_SQLITE_ERROR", errcode });
  expect(safeMessage(sqlite(5))).toMatch(/busy/);
  expect(safeMessage(sqlite(13))).toMatch(/full/);
  expect(safeMessage(sqlite(2067))).toBeUndefined();
  expect(safeMessage(new TypeError("private words"))).toBeUndefined();
  expect(safeMessage(new StoreError("fine"))).toBe("fine");
});

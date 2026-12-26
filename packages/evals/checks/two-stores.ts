// Does the same random things to SQLite and to Postgres and compares every answer.
// Run: node checks/two-stores.ts [seconds] [seed]. With MEMLANTERN_TEST_PG_URL it uses that server (its schema
// "memlantern" is deleted!), otherwise a Postgres inside this process.
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  connectPostgres,
  type Fact,
  PostgresStore,
  SqliteStore,
  type Store,
} from "@memlantern/core";
import { startPglite, testServer } from "../../core/test/store/pglite.ts";

const seconds = Number(process.argv[2] ?? 30);
const seed = Number(process.argv[3] ?? Date.now() % 100_000);
let state = seed;
const below = (n: number) => {
  state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
  return Math.floor((state / 2 ** 32) * n);
};
const pick = <T>(list: readonly T[]): T => list[below(list.length)] as T;

const WORDS = [
  ..."lives works likes sells bakery bakeries the of not running run Pune Jaipur Zürich café".split(
    " ",
  ),
  ..."ZX-4417 80-2217 3.18.2 12B B12 it's O'Brien 'quoted' \"double\" back\\slash :* <-> & | ! () %".split(
    " ",
  ),
  ..."पुणे रहती है 東京 🎉 a:1 'x':2B NULL -- ; drop $1 1e5 0x1F user@example.test".split(" "),
];
const text = () => Array.from({ length: 1 + below(6) }, () => pick(WORDS)).join(" ");
const DIM = 8;
const vector = () => Float32Array.from({ length: DIM }, () => below(1000) / 500 - 1 + 0.0005);
const scope = () => ({
  owner: pick(["a", "b"]),
  namespace: pick(["x", "y"]),
  ...(below(4) === 0 ? { session: pick(["s1", "s2"]) } : {}),
});

const dir = mkdtempSync(join(tmpdir(), "two-stores-"));
// The same clock for both, one step for each operation.
let now = Date.parse("2026-01-01T00:00:00Z");
const clock = () => now;
const url = testServer();
const lite = url ? undefined : await startPglite();
const connect = url
  ? () => connectPostgres(url)
  : (lite?.connect as () => ReturnType<typeof connectPostgres>);
const first = await connect();
await first.exec("drop schema if exists memlantern cascade");
await first.close();
const stores: [Store, Store] = [
  new SqliteStore(join(dir, "m.db"), clock),
  new PostgresStore(connect, clock),
];
for (const store of stores) await store.open({ embedModel: "random", embedDim: DIM });

/** Every store makes its own ids, so they are numbered in the order of appearance. */
const names: [Map<string, string>, Map<string, string>] = [new Map(), new Map()];
const back: [string, string][] = [];
const known: string[] = [];
function plain(side: 0 | 1, value: unknown): unknown {
  if (typeof value === "string") return names[side].get(value) ?? value;
  if (Array.isArray(value)) return value.map((item) => plain(side, item));
  if (value && typeof value === "object")
    return Object.fromEntries(
      Object.entries(value)
        .map(([key, item]) => [plain(side, key), plain(side, item)] as [string, unknown])
        .sort(([a], [b]) => (a < b ? -1 : 1)),
    );
  return value;
}
/** The same, except for the rounding of scores: SQLite calculates with fewer digits. */
function alike(a: unknown, b: unknown): boolean {
  if (typeof a === "number" && typeof b === "number") return Math.abs(a - b) < 1e-4;
  if (!a || !b || typeof a !== "object" || typeof b !== "object") return a === b;
  const [x, y] = [Object.entries(a), Object.entries(b)];
  return (
    x.length === y.length &&
    x.every(([key, item], i) => key === y[i]?.[0] && alike(item, y[i]?.[1]))
  );
}
const learn = (a: { id: string }, b: { id: string }) => {
  if (names[0].has(a.id) || names[1].has(b.id)) return;
  const name = `#${back.length}`;
  names[0].set(a.id, name);
  names[1].set(b.id, name);
  back.push([a.id, b.id]);
};
const facts: number[] = [];
const messages: number[] = [];
const real = (side: 0 | 1, n: number | undefined) =>
  n === undefined ? "nope" : (back[n]?.[side] ?? "nope");

let steps = 0;
let problem = "";
const seen = new Map<string, number>();
async function both(
  name: string,
  work: (store: Store, side: 0 | 1) => Promise<unknown>,
  sortScores = false,
) {
  now += 1000;
  seen.set(name, (seen.get(name) ?? 0) + 1);
  const run = async (side: 0 | 1) => {
    try {
      return { value: await work(stores[side], side) };
    } catch (error) {
      return { error: (error as Error).name };
    }
  };
  const [a, b] = [await run(0), await run(1)];
  const [x, y] = [a.value, b.value];
  const list = (value: unknown): value is { id: string }[] =>
    Array.isArray(value) && value.every((item) => item && typeof item === "object" && "id" in item);
  if (list(x) && list(y) && (name === "addMessages" || name === "exportAll"))
    for (const [i, item] of x.entries()) if (y[i]) learn(item, y[i]);
  const fact = (value: unknown) =>
    ((value as { fact?: Fact })?.fact ?? value) as { id: string } | undefined;
  if (fact(x)?.id && fact(y)?.id && !Array.isArray(x)) learn(fact(x) as Fact, fact(y) as Fact);
  let [p, q] = [plain(0, a), plain(1, b)];
  if (sortScores) {
    // The two rank words with slightly different numbers. The same facts must be found.
    const ids = (value: unknown) =>
      ((value as { value?: { id: string }[] }).value ?? []).map((item) => item.id).sort();
    [p, q] = [ids(p), ids(q)];
  }
  if (!alike(p, q))
    problem = `${name}, step ${steps}:\nsqlite   ${JSON.stringify(p)}\npostgres ${JSON.stringify(q)}`;
  return [x, y] as const;
}

const end = Date.now() + seconds * 1000;
while (Date.now() < end && !problem) {
  steps++;
  const s = scope();
  const f = facts.length ? pick(facts) : undefined;
  const m = messages.length ? pick(messages) : undefined;
  const body = {
    subject: pick(["user", "User", "O'Brien", "तारा"]),
    body: text(),
    kind: "attribute",
    origin: "stated",
  } as const;
  const v = vector();
  const add = () => {
    if (back.length > known.length) {
      facts.push(back.length - 1);
      known.push("");
    }
  };
  const action = below(20);
  if (action < 5) {
    await both("addFactOnce", (store, side) =>
      store.addFactOnce(
        s,
        { ...body, ...(m === undefined ? {} : { sources: [real(side, m)] }) },
        v,
      ),
    );
    add();
  } else if (action < 8) {
    await both("replaceFact", (store, side) => store.replaceFact(s, real(side, f), body, v));
    add();
  } else if (action === 8) {
    const why = pick(["asked", "wrong"] as const);
    await both("forgetFact", (store, side) => store.forgetFact(s, real(side, f), why));
  } else if (action === 9) {
    await both("forgetPart", (store, side) =>
      store.forgetPart(s, real(side, f), "asked", body.body, v),
    );
    add();
  } else if (action === 10) {
    const list = Array.from({ length: 1 + below(3) }, () => ({
      role: pick(["user", "assistant"]),
      text: text(),
      ...(below(2) ? { at: `2026-0${1 + below(9)}-01T00:00:00.000Z` } : {}),
      ...(below(2) ? { day: `2026-0${1 + below(9)}-02` } : {}),
    }));
    const before = back.length;
    const key = `b${below(40)}`;
    const hide = list.map(() => below(6) === 0);
    await both("addMessages", (store) => store.addMessages(s, list, key, hide));
    for (let i = before; i < back.length; i++) {
      messages.push(i);
      known.push("");
    }
    await both("hidden", (store) => store.hidden(s, [...list, { role: "user", text: "never" }]));
  } else if (action === 15) {
    await both("indexMessages", (store, side) =>
      store.indexMessages(s, [real(side, m), "nope"], [v, v]),
    );
  } else if (action === 11) {
    await both("addSources", (store, side) => store.addSources(s, real(side, f), [real(side, m)]));
  } else if (action === 12) {
    const g = facts.length ? pick(facts) : undefined;
    await both("addLinks", (store, side) =>
      store.addLinks(s, [{ from: real(side, f), to: real(side, g), label: "l" }]),
    );
  } else if (action === 13 && below(4) === 0) {
    const plainScope = { owner: s.owner, namespace: s.namespace };
    await both("purge", (store) => store.purge(plainScope));
  } else if (action === 14) {
    const batchKey = `k${below(3)}`;
    const batch = { added: below(9), replaced: 1, links: 0, digest: text(), prompts: "p" };
    await both("saveBatch", (store) => store.saveBatch(s, batchKey, batch));
    await both("batch", (store) => store.batch(s, "k1"));
  }
  const opts = { includeReplaced: below(2) === 0 };
  const ids = Array.from({ length: below(6) }, () => (facts.length ? pick(facts) : undefined));
  const idsOf = (side: 0 | 1) => ids.map((n) => real(side, n));
  const query = text();
  await both("nearest", (store) => store.nearest(s, v, 5, opts));
  await both("nearest forgotten", (store) => store.nearest(s, v, 5, { onlyForgotten: true }));
  await both("keyword", (store) => store.keyword(s, query, 1000, opts), true);
  await both("searchMessages", (store) => store.searchMessages(s, query, 1000), true);
  await both("messagesByWords", (store) => store.messagesByWords(s, query, 1000, opts), true);
  await both("messagesByMeaning", (store) => store.messagesByMeaning(s, v, 1000, opts));
  const some = Array.from({ length: below(6) }, () =>
    messages.length ? pick(messages) : undefined,
  );
  await both("quotes", (store, side) =>
    store.quotes(
      s,
      some.map((n) => real(side, n)),
      opts,
    ),
  );
  await both("linked", (store, side) => store.linked(s, idsOf(side), 10, opts));
  await both("facts", (store, side) =>
    store.facts(s, idsOf(side), { includeAll: opts.includeReplaced }),
  );
  await both("heard", (store, side) => store.heard(s, idsOf(side), opts));
  await both("saidAt", (store, side) => store.saidAt(s, idsOf(side)));
  await both("findSame", (store) => store.findSame(s, body.subject, body.body));
  await both("findForgotten", (store) => store.findForgotten(s, body.subject, body.body));
  if (steps % 10 === 0) {
    await both("exportAll", (store) => store.exportAll(s, { audit: true }));
    await both("exportAll", (store) => store.exportAll(s));
    const audit = { audit: below(2) === 0 };
    await both("links", (store) => store.links(s, audit));
  }
}
for (const store of stores) await store.close();
await lite?.lite.close();
rmSync(dir, { recursive: true });
if (problem) console.log(problem.slice(0, 3000));
console.log([...seen].map(([name, n]) => `${name} ${n}`).join(", "));
console.log(`${steps} steps, seed ${seed}. TWO STORES ${problem ? "FAIL" : "PASS"}`);
process.exit(problem ? 1 : 0);

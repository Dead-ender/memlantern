import { afterEach, beforeEach, describe, expect, test } from "vitest";
import { loadConfig } from "../src/config.ts";
import { Engine, type EngineOptions, openEngine } from "../src/engine.ts";
import {
  ConfigError,
  CredentialRefusedError,
  FactNotFoundError,
  InvalidInputError,
} from "../src/errors.ts";
import type { Reranker } from "../src/rerank/types.ts";
import { SqliteStore } from "../src/store/sqlite/store.ts";
import { fakeEmbedder } from "./fakes.ts";

let embedder: ReturnType<typeof fakeEmbedder>;
let store: SqliteStore;
let engine: Engine;
const make = (options: Partial<EngineOptions> = {}) =>
  new Engine({
    store,
    embedder,
    owner: "local",
    namespace: "default",
    similarMin: 0.3,
    ...options,
  });
beforeEach(async () => {
  embedder = fakeEmbedder();
  store = new SqliteStore(":memory:");
  await store.open({ embedModel: embedder.id, embedDim: embedder.dim });
  engine = make();
});
afterEach(() => store.close());

describe("remember", () => {
  test("stores, trims and returns the fact", async () => {
    const { fact, duplicate } = await engine.remember({
      subject: " Tara ",
      fact: " lives in Pune\n",
    });
    expect(fact).toMatchObject({ subject: "Tara", body: "lives in Pune", origin: "stated" });
    expect(duplicate).toBe(false);
  });
  test("shows similar facts, so a missed correction is noticed", async () => {
    const old = await engine.remember({ subject: "Tara", fact: "lives in Jaipur" });
    await engine.remember({ subject: "printer", fact: "needs toner" });
    const { similar } = await engine.remember({ subject: "Tara", fact: "lives in Pune" });
    expect(similar.map((f) => f.id)).toEqual([old.fact.id]);
  });
  test("a corrected fact is not listed as similar", async () => {
    const old = await engine.remember({ subject: "Tara", fact: "lives in Jaipur" });
    const next = await engine.remember({
      subject: "Tara",
      fact: "lives in Pune",
      replaces: old.fact.id,
    });
    expect(next.similar).toEqual([]);
    expect(next.fact.replaces).toBe(old.fact.id);
  });
  test("the same fact twice is stored once", async () => {
    const a = await engine.remember({ subject: "Tara", fact: "lives in Pune" });
    const b = await engine.remember({ subject: "tara", fact: "Lives in  Pune" });
    expect(b).toMatchObject({ duplicate: true, fact: { id: a.fact.id } });
    expect((await engine.export()).facts).toHaveLength(1);
  });
  test("the same fact sent several times at once is stored once", async () => {
    const same = { subject: "Tara", fact: "lives in Pune" };
    const all = await Promise.all([
      engine.remember(same),
      engine.remember(same),
      engine.remember(same),
    ]);
    expect(all.map((r) => r.duplicate).sort()).toEqual([false, true, true]);
    expect((await engine.export()).facts).toHaveLength(1);
  });
  test("facts that only look alike are both stored", async () => {
    await engine.remember({ subject: "math", fact: "the answer is 2⁵" });
    expect((await engine.remember({ subject: "math", fact: "the answer is 25" })).duplicate).toBe(
      false,
    );
  });
  test.each([
    ["wifi password", "is Tiger@99"],
    ["Tara's password", "Mango42tree"],
    ["wifi password", "Tiger@99 on the guest network"],
    ["password", "sunflower"],
    ["bank PIN", "4821"],
  ])("refuses a credential split over two fields: %s", async (subject, fact) => {
    await expect(engine.remember({ subject, fact })).rejects.toThrow(CredentialRefusedError);
  });
  test.each([
    ["password", "forgets it often"],
    ["password manager", "uses Bitwarden"],
    ["Tara's PIN code", "is in Pune"],
  ])("allows harmless facts about passwords: %s", async (subject, fact) => {
    expect((await engine.remember({ subject, fact })).fact.body).toBe(fact);
  });
  test("a fact can be remembered again after it was forgotten", async () => {
    const a = await engine.remember({ subject: "Tara", fact: "lives in Pune" });
    await engine.forget({ id: a.fact.id });
    expect((await engine.remember({ subject: "Tara", fact: "lives in Pune" })).duplicate).toBe(
      false,
    );
  });
  test("a credential is refused before the embedder sees it, even split over two fields", async () => {
    await expect(engine.remember({ subject: "a", fact: "password: Mango42tree" })).rejects.toThrow(
      CredentialRefusedError,
    );
    await expect(engine.remember({ subject: "wifi password", fact: "Tiger@99" })).rejects.toThrow(
      CredentialRefusedError,
    );
    expect(embedder.calls).toEqual([]);
    expect((await engine.export()).facts).toEqual([]);
  });
  test("a failed correction stores nothing", async () => {
    await expect(engine.remember({ subject: "a", fact: "b", replaces: "nope" })).rejects.toThrow(
      FactNotFoundError,
    );
    expect((await engine.export()).facts).toEqual([]);
  });
  test.each([
    { subject: "", fact: "x" },
    { subject: "x", fact: "   " },
    { subject: "x".repeat(201), fact: "x" },
    { subject: "x", fact: "x".repeat(4001) },
  ])("bad input is refused", async (input) => {
    await expect(engine.remember(input)).rejects.toThrow(InvalidInputError);
  });
});

describe("recall", () => {
  test("says which searches found each fact", async () => {
    const a = await engine.remember({ subject: "Leela", fact: "runs a bakery" });
    const b = await engine.remember({ subject: "shop", fact: "opens at seven" });
    await store.addLinks({ owner: "local", namespace: "default" }, [
      { from: a.fact.id, to: b.fact.id, label: "x" },
    ]);
    const found = await make({ retrievers: ["keyword", "links"] }).recall({ query: "bakery" });
    expect(found.map((f) => [f.id, f.foundBy])).toEqual([
      [a.fact.id, ["keyword"]],
      [b.fact.id, ["links"]],
    ]);
  });
  test("returns only the new value after a correction, and the old one on request", async () => {
    const old = await engine.remember({ subject: "Tara", fact: "lives in Jaipur" });
    await engine.remember({ subject: "Tara", fact: "lives in Pune", replaces: old.fact.id });
    expect((await engine.recall({ query: "where does Tara live" })).map((f) => f.body)).toEqual([
      "lives in Pune",
    ]);
    const all = await engine.recall({ query: "where does Tara live", includeReplaced: true });
    expect(all.map((f) => [f.body, f.state]).sort()).toEqual([
      ["lives in Jaipur", "replaced"],
      ["lives in Pune", "current"],
    ]);
  });
  test("respects the limit and never returns doubles", async () => {
    for (let i = 0; i < 30; i++)
      await engine.remember({ subject: `plant ${i}`, fact: "needs water" });
    expect(await engine.recall({ query: "plant water" })).toHaveLength(5);
    const twenty = await engine.recall({ query: "plant water", limit: 20 });
    expect(new Set(twenty.map((f) => f.id)).size).toBe(20);
  });
  test("does not embed the query when vector search is off", async () => {
    await make({ retrievers: ["keyword"] }).recall({ query: "x" });
    expect(embedder.calls).toEqual([]);
  });
  test.each([
    { query: " " },
    { query: "x", limit: 0 },
    { query: "x", limit: 21 },
    { query: "x", limit: 1.5 },
  ])("bad input is refused", async (input) => {
    await expect(engine.recall(input)).rejects.toThrow(InvalidInputError);
  });
  test("an empty memory returns an empty list", async () => {
    expect(await engine.recall({ query: "anything" })).toEqual([]);
  });

  const shortest: Reranker = { score: async (_, docs) => docs.map((d) => -d.length) };
  test("a reranker decides the final order", async () => {
    await engine.remember({ subject: "tea", fact: "likes tea tea tea with ginger and honey" });
    await engine.remember({ subject: "tea", fact: "hot" });
    const [first] = await make({ reranker: shortest }).recall({
      query: "tea ginger honey",
      limit: 1,
    });
    expect(first?.body).toBe("hot");
  });
  test("a failing reranker falls back to the fused order", async () => {
    await engine.remember({ subject: "tea", fact: "hot" });
    const broken: Reranker = {
      score: async () => {
        throw new Error("model gone");
      },
    };
    const short: Reranker = { score: async () => [] };
    for (const reranker of [broken, short]) {
      expect(await make({ reranker }).recall({ query: "tea" })).toHaveLength(1);
    }
  });
});

test("forget and purge", async () => {
  let cleared = 0;
  const own = make({ onPurge: () => cleared++ });
  const { fact } = await own.remember({ subject: "Tara", fact: "lives in Pune" });
  expect(await own.forget({ id: fact.id })).toEqual({ forgotten: true });
  expect(await own.forget({ id: fact.id })).toEqual({ forgotten: false });
  expect(await own.recall({ query: "Pune", includeReplaced: true })).toEqual([]);
  expect((await own.export()).facts).toEqual([]);
  expect((await own.export({ audit: true })).facts).toHaveLength(1);
  expect(await own.purge()).toEqual({ purged: 1 });
  expect((await own.export({ audit: true })).facts).toEqual([]);
  expect(cleared).toBe(1);
});

test("the LLM cache is cleared even if purging the store fails", async () => {
  let cleared = 0;
  const own = make({ onPurge: () => cleared++ });
  await store.close();
  await expect(own.purge()).rejects.toThrow();
  expect(cleared).toBe(1);
});

test("settings that cannot work are refused before anything is opened", async () => {
  const env = { HOME: "/nowhere" };
  const open = (extra: object) => openEngine(loadConfig({ ...env, ...extra }));
  await expect(
    open({ RECALLKIT_STORE: "postgres", RECALLKIT_PG_URL: "postgres://localhost/x" }),
  ).rejects.toThrow(ConfigError);
  await expect(open({ RECALLKIT_RERANK: "llm" })).rejects.toThrow(/LLM_MODELS/);
});

test("recall over 1,000 facts stays under 50 ms at p95", async () => {
  for (let i = 0; i < 1000; i++) {
    await engine.remember({
      subject: `person ${i}`,
      fact: `keeps ${i % 7} plants in room ${i % 31}`,
    });
  }
  const times: number[] = [];
  for (let i = 0; i < 60; i++) {
    const start = performance.now();
    await engine.recall({ query: `who keeps plants in room ${i % 31}` });
    times.push(performance.now() - start);
  }
  times.sort((a, b) => a - b);
  expect(times[56]).toBeLessThan(50);
});

import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { loadConfig } from "../src/config.ts";
import { Engine, type EngineOptions, openEngine } from "../src/engine.ts";
import { CredentialRefusedError, FactNotFoundError, InvalidInputError } from "../src/errors.ts";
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
  test("the reranker is loaded early as well, and a failure there stops nothing", async () => {
    const asked: string[] = [];
    const reranker: Reranker = {
      score: async (query) => {
        asked.push(query);
        throw new Error("no network");
      },
    };
    await make({ reranker }).warmUp();
    expect(asked).toHaveLength(1);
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

describe("quotes", () => {
  const scope = { owner: "local", namespace: "default" };
  const say = (key: string, ...texts: string[]) =>
    store.addMessages(
      scope,
      texts.map((text) => ({ role: "user", text })),
      key,
    );
  const spoken = (quotes: { message: { text: string }; reply?: { text: string } }[]) =>
    quotes.map((q) => [q.message.text, q.reply?.text]);

  test("are five at most, and the reranker puts the best first", async () => {
    for (let i = 0; i < 9; i++) await say(`k${i}`, `tea number ${"x".repeat(i + 1)}`);
    const longest: Reranker = { score: async (_, docs) => docs.map((d) => d.length) };
    const found = await make({ reranker: longest }).quotes({ query: "tea" });
    expect(found).toHaveLength(5);
    expect(found[0]?.message.text).toBe("tea number xxxxxxxxx");
  });
  test("up to twenty can be asked for, and the reranker reads no more than that", async () => {
    for (let i = 0; i < 30; i++) await say(`k${i}`, `tea number ${i}`);
    let read = 0;
    const score = async (_: string, docs: string[]) => {
      read = docs.length;
      return docs.map(() => 0);
    };
    const found = await make({ reranker: { score } }).quotes({ query: "tea", limit: 20 });
    expect([found.length, read]).toEqual([20, 20]);
  });
  test("the reranker reads who said it, and a question about the user as one", async () => {
    await say("a", "tea");
    const seen: unknown[] = [];
    const score = async (query: string, docs: string[]) => {
      seen.push(query, docs);
      return docs.map(() => 0);
    };
    await say("b", "my tea");
    await make({ reranker: { score } }).quotes({ query: "what is my tea?" });
    expect(seen[0]).not.toContain("my");
    expect(seen[1]).toEqual(expect.arrayContaining(["user: tea", "user: my tea"]));
  });
  test("a failing reranker keeps the order of the words", async () => {
    await say("a", "tea");
    await say("b", "tea and scones");
    const warnings: string[] = [];
    const score = async () => {
      throw new Error("model gone");
    };
    const found = await make({
      reranker: { score },
      onWarning: (text) => warnings.push(text),
    }).quotes({ query: "tea" });
    expect(found).toHaveLength(2);
    expect(warnings).toHaveLength(1);
  });
  test("what is shown already is not repeated, but a new reply is", async () => {
    const [a, b] = await say("a", "tea?", "tea with milk", "oh");
    const show = (m = a) => ({ role: "user", text: m?.text ?? "", at: m?.at ?? "" });
    expect(spoken(await engine.quotes({ query: "tea" }, [show(a), show(b)]))).toEqual([
      ["tea with milk", "oh"],
    ]);
    await say("b", "plums");
    const [plums] = await store.searchMessages(scope, "plums", 1);
    expect(await engine.quotes({ query: "plums" }, [show(plums)])).toEqual([]);
  });
  test("a question is read once for facts and quotes, and again after a failure", async () => {
    await engine.recall({ query: "tea" });
    await engine.quotes({ query: "tea" });
    expect(embedder.calls).toEqual(["tea"]);
    const embed = vi.spyOn(embedder, "embed").mockRejectedValueOnce(new Error("gone"));
    await expect(engine.recall({ query: "plums" })).rejects.toThrow("gone");
    await engine.recall({ query: "plums" });
    expect(embed).toHaveBeenCalledTimes(2);
  });
  test("long messages are cut", async () => {
    await say("a", `tea ${"y".repeat(900)}`, "z".repeat(900));
    const [first] = await engine.quotes({ query: "tea" });
    expect(first?.message.text).toHaveLength(501);
    expect(first?.reply?.text).toHaveLength(501);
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
  await expect(open({ MEMLANTERN_RERANK: "llm" })).rejects.toThrow(/LLM_MODELS/);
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

describe("forgetting a part of a fact", () => {
  const body = "works for Pelican, office on the 7th floor";
  const keep = "has an office on the 7th floor";
  const states = async (engine: Engine) =>
    (await engine.export({ audit: true })).facts.map((f) => [f.body, f.state]);

  test("the rest stays as a fact of its own, with nothing that leads back", async () => {
    const engine = make();
    const { fact } = await engine.remember({ subject: "user", fact: body, kind: "event" });
    const result = await engine.forget({ id: fact.id, keep });
    expect(result).toMatchObject({
      forgotten: true,
      kept: { subject: "user", body: keep, kind: "event", state: "current", replaces: null },
    });
    expect(await states(engine)).toEqual([
      [body, "forgotten"],
      [keep, "current"],
    ]);
    const found = await engine.recall({ query: "Pelican office", includeReplaced: true });
    expect(found.map((f) => f.body)).toEqual([keep]);
    await engine.purge();
    expect(await states(engine)).toEqual([[keep, "current"]]);
  });
  test("what is kept must leave something out, and must not be a secret", async () => {
    const engine = make();
    const { fact } = await engine.remember({ subject: "user", fact: body });
    for (const bad of [body, body.toUpperCase(), `${body} in the tower`])
      await expect(engine.forget({ id: fact.id, keep: bad })).rejects.toThrow(InvalidInputError);
    await expect(engine.forget({ id: fact.id, keep: "password: Tiger@99" })).rejects.toThrow(
      CredentialRefusedError,
    );
    // Nothing is forgotten when the request is refused.
    expect(await states(engine)).toEqual([[body, "current"]]);
  });
  test("a mistake in the newest version leaves the earlier one in the history", async () => {
    const engine = make();
    const { fact: first } = await engine.remember({ subject: "user", fact: "works for Heron" });
    const { fact } = await engine.remember({ subject: "user", fact: body, replaces: first.id });
    await engine.forget({ id: fact.id, keep, why: "wrong" });
    expect(await states(engine)).toEqual([
      ["works for Heron", "replaced"],
      [body, "forgotten"],
      [keep, "current"],
    ]);
  });
  test("a part that is already stored is not stored twice", async () => {
    const engine = make();
    const old = await engine.remember({ subject: "user", fact: keep });
    const { fact } = await engine.remember({ subject: "user", fact: body });
    expect((await engine.forget({ id: fact.id, keep })).kept?.id).toBe(old.fact.id);
    expect(await states(engine)).toHaveLength(2);
  });
  test("nothing outdated becomes true again, and an unknown id keeps nothing", async () => {
    const engine = make();
    const { fact } = await engine.remember({ subject: "user", fact: body });
    await engine.remember({ subject: "user", fact: "is retired", replaces: fact.id });
    await expect(engine.forget({ id: fact.id, keep })).rejects.toThrow(/outdated/);
    expect(await engine.forget({ id: "nope", keep })).toEqual({ forgotten: false });
    await engine.forget({ id: fact.id });
    expect(await engine.forget({ id: fact.id, keep })).toEqual({ forgotten: false });
    expect(await states(engine)).toHaveLength(2);
  });
  test("it stays in its session, and other owners cannot reach it", async () => {
    const engine = make();
    const { fact } = await engine.remember({ subject: "user", fact: body, session: "s1" });
    expect(await engine.withOwner("other").forget({ id: fact.id, keep })).toEqual({
      forgotten: false,
    });
    expect((await engine.forget({ id: fact.id, keep })).kept?.session).toBe("s1");
    expect(await engine.recall({ query: "office" })).toEqual([]);
  });
});

test("a fact cannot replace itself: that is a correction in which the new words are missing", async () => {
  const engine = make();
  const { fact } = await engine.remember({ subject: "user", fact: "plays the drums" });
  const again = { subject: "User", fact: "Plays the  drums", replaces: fact.id };
  await expect(engine.remember(again)).rejects.toThrow(/the new fact/);
  expect((await engine.export()).facts).toMatchObject([{ id: fact.id, state: "current" }]);
  await engine.remember({ subject: "user", fact: "plays the bass", replaces: fact.id });
  expect((await engine.export()).facts.map((f) => f.state)).toEqual(["replaced", "current"]);
});

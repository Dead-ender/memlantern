import { afterEach, beforeEach, expect, test } from "vitest";
import { Engine } from "../../src/engine.ts";
import { SqliteStore } from "../../src/store/sqlite/store.ts";
import { fakeEmbedder } from "../fakes.ts";

let engine: Engine;
beforeEach(async () => {
  const embedder = fakeEmbedder();
  const store = new SqliteStore(":memory:");
  await store.open({ embedModel: embedder.id, embedDim: embedder.dim });
  engine = new Engine({ store, embedder, owner: "o", namespace: "n" });
});
afterEach(() => engine.close());

const add = async (...facts: string[]) => {
  const stored = [];
  for (const text of facts) {
    const [subject = "", fact = ""] = text.split(": ");
    stored.push((await engine.remember({ subject, fact })).fact);
  }
  return stored;
};
const recall = async (query: string, limit = 5) =>
  (await engine.recall({ query, limit })).map((f) => `${f.subject}: ${f.body}`);
const CLOSED = ["pool", "shop", "museum", "bakery", "school", "library"].map(
  (place) => `the ${place}: is closed on public holidays`,
);

test("a fact about someone brings the fact that says who that is", async () => {
  await add("user: dentist is Dr. Marwick", ...CLOSED, "Dr. Marwick: is closed on Wednesdays");
  const found = await recall("closed on Wednesdays");
  expect(found.slice(0, 2)).toEqual([
    "Dr. Marwick: is closed on Wednesdays",
    "user: dentist is Dr. Marwick",
  ]);
  expect(found).toHaveLength(5);
});
test("and the other way round", async () => {
  await add(
    "Dr. Marwick: only works mornings",
    ...CLOSED,
    "user: closed account with dentist Dr. Marwick",
  );
  expect((await recall("closed account dentist")).slice(0, 2)).toEqual([
    "user: closed account with dentist Dr. Marwick",
    "Dr. Marwick: only works mornings",
  ]);
});
test("only whole names count, and names that are everywhere connect nothing", async () => {
  await add("user: likes Annapolis", ...CLOSED, "Anna: is closed on Wednesdays");
  expect(await recall("closed on Wednesdays")).not.toContain("user: likes Annapolis");
  await add("user: met Anna", "user: called Anna", "user: paid Anna", "user: saw Anna");
  expect((await recall("closed on Wednesdays")).join()).not.toMatch(/met|called|paid|saw/);
});
test("forgotten and outdated facts are not brought along", async () => {
  const [gone, old] = await add(
    "user: dentist is Dr. Marwick",
    "user: aunt is Dr. Marwick",
    ...CLOSED,
  );
  await add("Dr. Marwick: is closed on Wednesdays");
  await engine.forget({ id: gone?.id ?? "" });
  await engine.remember({ subject: "user", fact: "has no aunt", replaces: old?.id });
  expect((await recall("closed on Wednesdays")).join()).not.toMatch(/dentist|aunt is/);
});
test("the limit holds, and the best results stay", async () => {
  await add("user: dentist is Dr. Marwick", ...CLOSED, "Dr. Marwick: is closed on Wednesdays");
  expect(await recall("closed on Wednesdays", 1)).toEqual(["Dr. Marwick: is closed on Wednesdays"]);
  const plain = await recall("closed on Wednesdays", 20);
  expect(new Set(plain).size).toBe(plain.length);
});

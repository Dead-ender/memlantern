import { expect, test } from "vitest";
import { fuse } from "../../src/retrieve/fuse.ts";

const item = (id: string, score: number) => ({ id, score });
const order = (lists: Parameters<typeof fuse>[0]) => fuse(lists).map((r) => r.id);

test("half the score comes from meaning and half from words, each measured against its best match", () => {
  const found = fuse({
    vector: [item("a", 0.9), item("b", 0.8), item("c", 0.5)],
    keyword: [item("b", 6), item("d", 3)],
  });
  expect(found.map((r) => r.id)).toEqual(["b", "a", "d", "c"]);
  expect(found[0]?.score).toBeCloseTo(0.5 * 0.75 + 0.5);
  expect(found[1]?.score).toBeCloseTo(0.5);
  expect(found[2]?.score).toBeCloseTo(0.25);
  expect(found[3]?.score).toBe(0);
  expect(found[0]?.foundBy).toEqual(["vector", "keyword"]);
});
// By rank alone, b would win: it is second and first.
test("a much stronger match beats one that is only high up in both lists", () => {
  const vector = [item("a", 0.9), item("b", 0.41), item("c", 0.4)];
  const keyword = [item("b", 5), item("a", 4.9)];
  expect(order({ vector, keyword })).toEqual(["a", "b", "c"]);
});
test("linked facts count as much as a match of the same strength", () => {
  const found = fuse({
    vector: [item("a", 0.9), item("b", 0.1)],
    links: [item("c", 1), item("d", 0.5)],
  });
  expect(found.map((r) => [r.id, r.score])).toEqual([
    ["a", 0.5],
    ["c", 0.5],
    ["d", 0.25],
    ["b", 0],
  ]);
});
test("a single match, equal matches and matches without any weight still count in full", () => {
  expect(fuse({ vector: [item("a", 0.3)] })[0]?.score).toBe(0.5);
  expect(fuse({ vector: [item("a", 0.3), item("b", 0.3)] }).map((r) => r.score)).toEqual([
    0.5, 0.5,
  ]);
  expect(fuse({ keyword: [item("a", 0)] })[0]?.score).toBe(0.5);
});
test("ties keep the order of the lists, repeats count once, empty lists are fine", () => {
  expect(order({ vector: [item("a", 1)], keyword: [item("b", 1)], links: [item("c", 1)] })).toEqual(
    ["a", "b", "c"],
  );
  expect(fuse({ vector: [item("a", 1), item("a", 1)], keyword: [] })).toEqual([
    { id: "a", score: 0.5, foundBy: ["vector"] },
  ]);
  expect(fuse({})).toEqual([]);
});

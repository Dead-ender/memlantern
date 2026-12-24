import { expect, test } from "vitest";
import { rrf } from "../../src/retrieve/rrf.ts";

test("adds 1 / (k + rank) for every list that found the item", () => {
  const [first, second, third] = rrf({ vector: ["a", "b"], keyword: ["b", "c"] }, 60);
  expect(first).toEqual({ id: "b", score: 1 / 62 + 1 / 61, foundBy: ["vector", "keyword"] });
  expect(second).toEqual({ id: "a", score: 1 / 61, foundBy: ["vector"] });
  expect(third?.id).toBe("c");
});
test("ties keep the order of the lists, so results never shuffle", () => {
  expect(rrf({ vector: ["a"], keyword: ["b"], links: ["c"] }).map((r) => r.id)).toEqual([
    "a",
    "b",
    "c",
  ]);
});
test("a smaller k favours top ranks more", () => {
  const lists = { vector: ["a", "x", "b"], keyword: ["c", "y", "b"] };
  expect(rrf(lists, 60)[0]?.id).toBe("b");
  expect(rrf(lists, 0)[0]?.id).toBe("a");
});
test("a repeated item in one list counts once, and empty lists are fine", () => {
  expect(rrf({ vector: ["a", "a"], keyword: [] })).toEqual([
    { id: "a", score: 1 / 61, foundBy: ["vector"] },
  ]);
  expect(rrf({})).toEqual([]);
});

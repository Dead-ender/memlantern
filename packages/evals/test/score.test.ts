import { describe, expect, test } from "vitest";
import { scoreRetrieval } from "../src/score/retrieval.ts";
import { admitsUnknown, contains, meets, tokenF1 } from "../src/score/text.ts";

describe("contains", () => {
  test.each([
    ["You live in Pune.", "pune", true],
    ["Punekar food", "Pune", false],
    ["closed on Tuesdays", "Tuesday", true],
    ["It is in **Pune**", "Pune", true],
    ["the article VK-88-Oak", "VK-88-Oak", true],
    ["NIM-20781", "NIM-2078", false],
    ["on June 17", "17 June|June 17", true],
    ["Low‑salt food", "low-salt", true],
    ["version 3.18.2", "3.18.2", true],
    ["version 3x18x2", "3.18.2", false],
    ["you are vegetarian", "vegan", false],
    ["1204", "4", false],
  ])("%s / %s", (text, wanted, right) => {
    expect(contains(text, wanted)).toBe(right);
  });
});

describe("admitsUnknown", () => {
  test.each([
    "I don't know the name of your brother.",
    "I don't have any information about that.",
    "You haven't told me the title yet.",
    "There is no record of a street address.",
    "I couldn’t find anything about it.",
    "I'm not sure, could you tell me?",
    "That isn't something you have mentioned. It was never mentioned.",
  ])("%s", (answer) => expect(admitsUnknown(answer)).toBe(true));
  test.each([
    "Your brother is called Tom.",
    "It is at 10 o'clock on Saturday.",
    "The title is 'Fire Mountains'. Enjoy reading!",
  ])("%s", (answer) => expect(admitsUnknown(answer)).toBe(false));
});

test("an answer must have everything, nothing forbidden, and not be empty", () => {
  expect(meets("Pune", { all: ["Pune"], not: ["Jaipur"] })).toBe(true);
  expect(meets("You moved from Jaipur to Pune", { all: ["Pune"], not: ["Jaipur"] })).toBe(false);
  expect(meets("", { not: ["Jaipur"] })).toBe(false);
  expect(meets("He is called Tom", { unknown: true })).toBe(false);
});

test("an answer that starts with not knowing is wrong, except where that can be right", () => {
  const vague = "I don't have information about your hives. You know Tamsin, who has eleven hives.";
  expect(meets(vague, { all: ["eleven"] })).toBe(false);
  expect(meets(vague, { all: ["eleven"], mayNotKnow: true })).toBe(true);
  expect(meets("You have eleven hives. I don't have more details.", { all: ["eleven"] })).toBe(
    true,
  );
  expect(meets("CF-309.2 fits. I don't know the price.", { all: ["CF-309"] })).toBe(true);
});

test("token F1 counts shared words once and ignores articles", () => {
  expect(tokenF1("The red car", "a red car")).toBe(1);
  expect(tokenF1("red red red", "red car")).toBeCloseTo(0.4);
  expect(tokenF1("blue", "red")).toBe(0);
  expect(tokenF1("", "")).toBe(0);
});

describe("scoreRetrieval", () => {
  test("one expected value in second place", () => {
    const s = scoreRetrieval(["tea", "lives in Pune"], ["Pune"], []);
    expect(s).toMatchObject({ recall: 1, mrr: 0.5, stale: false });
    expect(s.ndcg).toBeCloseTo(1 / Math.log2(3));
  });
  test("a missing value lowers recall and nDCG", () => {
    const s = scoreRetrieval(["a one", "b"], ["one", "two"], []);
    expect(s.recall).toBe(0.5);
    expect(s.ndcg).toBeLessThan(1);
    expect(s.ndcg).toBeGreaterThan(0.5);
  });
  test("perfect order gives exactly 1, also when one result has everything", () => {
    expect(scoreRetrieval(["one two", "x"], ["one", "two"], []).ndcg).toBe(1);
    expect(scoreRetrieval(["one", "two", "x"], ["one", "two"], []).ndcg).toBe(1);
  });
  test("nothing found", () => {
    expect(scoreRetrieval([], ["one"], ["x"])).toEqual({
      recall: 0,
      mrr: 0,
      ndcg: 0,
      stale: false,
    });
  });
  test("an old value is stale, unless the same result gives the new one", () => {
    expect(scoreRetrieval(["lives in Jaipur"], ["Pune"], ["Jaipur"]).stale).toBe(true);
    expect(scoreRetrieval(["moved from Jaipur to Pune"], ["Pune"], ["Jaipur"]).stale).toBe(false);
  });
});

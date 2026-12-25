import { expect, test } from "vitest";
import { crossEncoder } from "../../src/rerank/cross-encoder.ts";

test("the small reranker only reads English, so a question in another script keeps the order it had", async () => {
  // No model is there, so this would fail if it tried to read the question.
  const { score } = crossEncoder("/nowhere");
  expect(await score("चाय कैसी लगती है?", ["user: चाय पसंद है", "user: likes tea"])).toEqual([0, 0]);
});

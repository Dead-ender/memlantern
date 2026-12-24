import { expect, test } from "vitest";
import { withSpan } from "../src/telemetry.ts";

test("returns the result and passes errors through", async () => {
  expect(await withSpan("recall", { count: 1 }, async () => 7)).toBe(7);
  const error = new Error("boom");
  await expect(
    withSpan("recall", {}, async () => {
      throw error;
    }),
  ).rejects.toBe(error);
});

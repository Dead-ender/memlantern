import { expect, test } from "vitest";
import pkg from "../package.json" with { type: "json" };
import { VERSION } from "../src/index.ts";

test("VERSION matches package.json", () => {
  expect(VERSION).toBe(pkg.version);
});

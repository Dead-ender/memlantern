import { VERSION } from "@recallkit/core";
import { expect, test } from "vitest";
import { PROTOCOL_VERSION, SYSTEM_UNDER_TEST } from "../src/index.ts";

test("evals name the protocol and the core version they measure", () => {
  expect(PROTOCOL_VERSION).toBe("v2");
  expect(SYSTEM_UNDER_TEST).toBe(`recallkit@${VERSION}`);
});

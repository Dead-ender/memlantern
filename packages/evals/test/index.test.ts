import { VERSION } from "@memlantern/core";
import { expect, test } from "vitest";
import { PROTOCOL_VERSION, SYSTEM_UNDER_TEST } from "../src/index.ts";

test("evals name the protocol and the core version they measure", () => {
  expect(PROTOCOL_VERSION).toBe("v3");
  expect(SYSTEM_UNDER_TEST).toBe(`memlantern@${VERSION}`);
});

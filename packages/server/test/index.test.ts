import { VERSION } from "@recallkit/core";
import { expect, test } from "vitest";
import { SERVER_NAME, SERVER_VERSION } from "../src/index.ts";

test("server reports its name and the core version", () => {
  expect(SERVER_NAME).toBe("recallkit");
  expect(SERVER_VERSION).toBe(VERSION);
});

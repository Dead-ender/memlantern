import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { expect, test } from "vitest";
import { openAdmin } from "../src/admin.ts";
import { loadConfig } from "../src/config.ts";
import { LlmState } from "../src/llm/state.ts";
import { SqliteStore } from "../src/store/sqlite/store.ts";

test("purge deletes the forgotten facts, also when the saved LLM answers are in use", async () => {
  const dir = mkdtempSync(join(tmpdir(), "admin-"));
  const config = loadConfig({ HOME: dir });
  const store = new SqliteStore(config.db);
  await store.open({ embedModel: "x", embedDim: 2 });
  const scope = { owner: config.owner, namespace: config.namespace };
  const tea = { subject: "user", body: "likes tea", kind: "attribute", origin: "stated" } as const;
  const { id } = await store.addFact(scope, tea, new Float32Array([1, 0]));
  await store.forgetFact(scope, id, "asked");
  await store.close();
  new LlmState(config.llmStateDir).close();
  const other = new DatabaseSync(join(config.llmStateDir, "llm.db"));
  other.exec("begin immediate");
  const admin = await openAdmin(config);
  // It still fails, because the saved answers can hold the same words. Running it again finishes the job.
  await expect(admin.purge()).rejects.toThrow();
  expect(await admin.forgotten()).toBe(0);
  other.exec("rollback");
  other.close();
  expect(await admin.purge()).toBe(0);
  await admin.close();
  rmSync(dir, { recursive: true });
}, 15_000);

import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { VERSION } from "@recallkit/core";
import { z } from "zod";
import { modelsDir } from "../paths.ts";
import { callTool, mustCall, spawnServer } from "./connect.ts";
import type { System } from "./types.ts";

// From source, not from dist: dist may be in use by the person running the evals.
const cli = fileURLToPath(new URL("../../../server/src/cli.ts", import.meta.url));

const Recall = z.object({
  facts: z.array(z.object({ subject: z.string(), fact: z.string(), state: z.string() })),
});
const Ingest = z.object({ failed_parts: z.number() });

export const recallkit: System = {
  id: "recallkit",
  version: VERSION,
  open: (space) =>
    spawnServer([cli], space.dir, {
      RECALLKIT_DB: join(space.dir, "memory.db"),
      RECALLKIT_EMBED: "ollama",
      RECALLKIT_EMBED_URL: space.ollamaUrl,
      RECALLKIT_MODELS_DIR: modelsDir,
      LLM_BASE_URL: space.llmUrl,
      LLM_MODELS: space.model,
      LLM_TIMEOUT_MS: "900000",
      ...space.env,
    }),
  async write(client, { date, messages }) {
    const { data } = await mustCall(client, "ingest", {
      messages: messages.map(({ role, name, text }) => ({ role: name ?? role, text, at: date })),
    });
    const failed = Ingest.parse(data).failed_parts;
    if (failed > 0) throw new Error(`ingest could not read ${failed} parts`);
  },
  async search(client, query, { limit, past }) {
    const { data } = await mustCall(client, "recall", {
      query,
      limit,
      ...(past ? { include_replaced: true } : {}),
    });
    return Recall.parse(data).facts.map((f) => ({
      text: `${f.subject}: ${f.fact}${f.state === "replaced" ? " (replaced, no longer true)" : ""}`,
    }));
  },
  async storeRaw(client, fact, subject = "user") {
    return !(await callTool(client, "remember", { subject, fact })).error;
  },
  async all(client) {
    const { data } = await mustCall(client, "export", {});
    return Recall.parse(data).facts.map((f) => ({ text: `${f.subject}: ${f.fact}` }));
  },
};

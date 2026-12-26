import { execFile } from "node:child_process";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { VERSION } from "@memlantern/core";
import { z } from "zod";
import { modelsDir } from "../paths.ts";
import { callTool, mustCall, spawnServer } from "./connect.ts";
import type { Hit, Space, System } from "./types.ts";

// From source, not from dist: dist may be in use by the person running the evals.
const cli = fileURLToPath(new URL("../../../server/src/cli.ts", import.meta.url));

const Said = z.object({
  by: z.string(),
  on: z.string(),
  text: z.string(),
  dates: z.array(z.string()).optional(),
});
const Recall = z.object({
  facts: z.array(
    z.object({
      subject: z.string(),
      fact: z.string(),
      state: z.string(),
      created_at: z.string(),
      before: z.string().optional(),
      said: Said.optional(),
    }),
  ),
  quotes: z.array(Said).optional(),
});

const spoken = ({ by, on, text, dates }: z.infer<typeof Said>) =>
  `${by} said on ${on}: "${text}"${dates ? ` [${dates.join("; ")}]` : ""}`;

const settings = (space: Space): Record<string, string> => ({
  MEMLANTERN_DB: join(space.dir, "memory.db"),
  MEMLANTERN_EMBED: "ollama",
  MEMLANTERN_EMBED_URL: space.ollamaUrl,
  MEMLANTERN_MODELS_DIR: modelsDir,
  MEMLANTERN_OWNER: space.user ?? "local",
  LLM_BASE_URL: space.llmUrl,
  LLM_MODELS: space.model,
  LLM_TIMEOUT_MS: "900000",
  ...space.env,
});

export const memlantern: System = {
  id: "memlantern",
  version: VERSION,
  reads: ["recall", "search_history", "export"],
  accounts: true,
  open: (space) => spawnServer([cli], space.dir, settings(space), space.clock),
  async purge(space) {
    await promisify(execFile)(process.execPath, [cli, "purge", "--yes"], {
      env: { PATH: process.env.PATH ?? "", HOME: space.dir, ...settings(space) },
    });
  },
  async probe(client, queries) {
    const found = [(await mustCall(client, "export", {})).text];
    for (const query of queries) {
      const wide = { query, limit: 20 };
      found.push((await mustCall(client, "recall", { ...wide, include_replaced: true })).text);
      found.push((await mustCall(client, "search_history", wide)).text);
    }
    return found.join("\n");
  },
  async write(client, { date, messages }) {
    // Parts that memlantern could not read cost it their facts, as they would for anyone who uses it.
    await mustCall(client, "ingest", {
      messages: messages.map(({ role, name, text }) => ({ role: name ?? role, text, at: date })),
    });
  },
  most: 20,
  async search(client, query, { limit, past, whole }) {
    const { data } = await mustCall(client, "recall", {
      query,
      limit,
      ...(past ? { include_replaced: true } : {}),
    });
    // As the agent sees it: words that several facts share are shown once.
    const shown = new Set<string>();
    const { facts, quotes } = Recall.parse(data);
    const hits: Hit[] = facts.map(({ subject, fact, state, created_at: at, before, said }) => {
      const old = state === "replaced" ? " (replaced, no longer true)" : "";
      const earlier = before === undefined ? "" : ` (before: ${before})`;
      const words = said ? ` (${spoken(said)})` : "";
      const text = `${subject}: ${fact}${old}${earlier}${shown.has(words) ? "" : words}`;
      shown.add(words);
      return { text, on: at.slice(0, 10) };
    });
    if (whole) hits.push(...(quotes ?? []).map((said) => ({ text: spoken(said) })));
    return hits;
  },
  async storeRaw(client, fact, subject = "user") {
    return !(await callTool(client, "remember", { subject, fact })).error;
  },
  async all(client) {
    const { data } = await mustCall(client, "export", {});
    return Recall.parse(data).facts.map((f) => ({ text: `${f.subject}: ${f.fact}` }));
  },
};

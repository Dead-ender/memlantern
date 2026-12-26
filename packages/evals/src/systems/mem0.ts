import { existsSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { mustCall, spawnServer } from "./connect.ts";
import type { System } from "./types.ts";

const server = fileURLToPath(new URL("./mem0-server.ts", import.meta.url));
const installed = new URL("../../mem0/node_modules/mem0ai/package.json", import.meta.url);
const parse = (text: string) => JSON.parse(text) as { memory: string; createdAt?: string }[];

export const mem0: System = {
  id: "mem0",
  version: existsSync(installed)
    ? (JSON.parse(readFileSync(installed, "utf8")) as { version: string }).version
    : "not installed",
  reads: ["search_memories"],
  accounts: true,
  async open(space, { harness = false } = {}) {
    if (!existsSync(installed)) {
      throw new Error("Mem0 is not installed. Run: npm ci --prefix packages/evals/mem0");
    }
    return spawnServer(
      [server],
      space.dir,
      {
        MEM0_TELEMETRY: "false",
        EVAL_DIR: space.dir,
        EVAL_LLM_URL: space.llmUrl,
        EVAL_MODEL: space.model,
        EVAL_OLLAMA_URL: space.ollamaUrl,
        EVAL_USER: space.user ?? "user",
        ...(harness ? { EVAL_HARNESS: "1" } : {}),
      },
      space.clock,
    );
  },
  async probe(client, queries) {
    const found = [(await mustCall(client, "all", {})).text];
    for (const query of queries)
      found.push((await mustCall(client, "search_memories", { query, limit: 20 })).text);
    return found.join("\n");
  },
  async write(client, { date, messages }) {
    // The open-source version refuses its own `timestamp` option, so the date goes into the text.
    const dated = (text: string, i: number) => (i === 0 ? `[${date}] ${text}` : text);
    await mustCall(client, "add_messages", {
      messages: messages.map(({ role, name, text }, i) =>
        name
          ? { role: "user", content: dated(`${name}: ${text}`, i) }
          : { role, content: dated(text, i) },
      ),
    });
  },
  // Its own limit is 20; the harness may ask for more, so that it can fill the same room.
  most: 100,
  async search(client, query, { limit }) {
    const { text } = await mustCall(client, "search_memories", { query, limit });
    return parse(text).map(({ memory, createdAt }) => ({
      text: memory,
      ...(createdAt ? { on: createdAt.slice(0, 10) } : {}),
    }));
  },
  async storeRaw(client, fact, subject) {
    await mustCall(client, "add_raw", { text: subject ? `${subject} ${fact}` : fact });
    return true;
  },
  async all(client) {
    const { text } = await mustCall(client, "all", {});
    return parse(text).map(({ memory }) => ({ text: memory }));
  },
};

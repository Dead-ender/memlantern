// A small MCP server in front of the open-source Mem0 library, which has none for Node.
// Mem0 lives in its own folder, because it needs other versions of our dependencies.
import { createRequire } from "node:module";
import { join } from "node:path";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";

type Item = { id: string; memory: string; createdAt?: string };
type Message = { role: string; content: string };
type Memory = {
  add(
    messages: string | Message[],
    options: { userId: string; infer?: boolean },
  ): Promise<{ results: Item[] }>;
  search(
    query: string,
    options: { topK: number; filters: { user_id: string } },
  ): Promise<{ results: Item[] }>;
  getAll(options: { topK: number; filters: { user_id: string } }): Promise<{ results: Item[] }>;
  update(id: string, options: { text: string }): Promise<unknown>;
  delete(id: string): Promise<unknown>;
};

const env = (name: string) => {
  const value = process.env[name];
  if (!value) throw new Error(`${name} is not set`);
  return value;
};
// Anything printed to stdout would break the MCP channel.
console.log = console.error;
console.info = console.error;

const load = createRequire(new URL("../../mem0/package.json", import.meta.url));
const { Memory } = load("mem0ai/oss") as { Memory: new (config: object) => Memory };
const memory = new Memory({
  disableHistory: true,
  llm: {
    provider: "openai",
    config: { apiKey: "none", baseURL: env("EVAL_LLM_URL"), model: env("EVAL_MODEL") },
  },
  embedder: {
    provider: "ollama",
    config: { model: "nomic-embed-text", url: env("EVAL_OLLAMA_URL"), embeddingDims: 768 },
  },
  vectorStore: {
    provider: "memory",
    config: {
      collectionName: "evals",
      dimension: 768,
      dbPath: join(env("EVAL_DIR"), "mem0.db"),
    },
  },
});
const userId = env("EVAL_USER");

const server = new McpServer(
  { name: "mem0", version: "0" },
  {
    instructions:
      "Mem0 is the user's long-term memory. add_memory takes plain text, works out the facts in it and stores them. search_memories finds stored memories by meaning and returns their ids. update_memory changes a memory and delete_memory removes one.",
  },
);
const reply = (value: unknown) => ({
  content: [
    { type: "text" as const, text: typeof value === "string" ? value : JSON.stringify(value) },
  ],
});
const brief = ({ results }: { results: Item[] }) =>
  results.map(({ id, memory, createdAt }) => ({ id, memory, createdAt }));

server.registerTool(
  "add_memory",
  {
    description:
      "Store something about the user for later conversations. Mem0 extracts the facts from the text.",
    inputSchema: { text: z.string().min(1).describe("What to remember, in plain words.") },
  },
  async ({ text }) => reply(brief(await memory.add([{ role: "user", content: text }], { userId }))),
);
server.registerTool(
  "search_memories",
  {
    description:
      "Search the stored memories by meaning. Call this before answering anything that depends on earlier conversations.",
    inputSchema: {
      query: z.string().min(1),
      limit: z
        .number()
        .int()
        .min(1)
        .max(process.env.EVAL_HARNESS ? 100 : 20)
        .optional()
        .describe("Default: 5."),
    },
  },
  async ({ query, limit = 5 }) =>
    reply(brief(await memory.search(query, { topK: limit, filters: { user_id: userId } }))),
);
server.registerTool(
  "update_memory",
  {
    description: "Replace the text of a stored memory that is no longer right.",
    inputSchema: {
      id: z.string().min(1).describe("Id from search_memories."),
      text: z.string().min(1),
    },
  },
  async ({ id, text }) => {
    await memory.update(id, { text });
    return reply("Updated.");
  },
);
server.registerTool(
  "delete_memory",
  {
    description: "Delete a stored memory.",
    inputSchema: { id: z.string().min(1).describe("Id from search_memories.") },
  },
  async ({ id }) => {
    await memory.delete(id);
    return reply("Deleted.");
  },
);

// Only for the harness. The agent never sees these.
if (process.env.EVAL_HARNESS) {
  server.registerTool(
    "add_messages",
    {
      inputSchema: {
        messages: z.array(z.object({ role: z.string(), content: z.string() })),
      },
    },
    async ({ messages }) => reply(brief(await memory.add(messages, { userId }))),
  );
  server.registerTool("all", {}, async () =>
    reply(brief(await memory.getAll({ topK: 1000, filters: { user_id: userId } }))),
  );
  server.registerTool("add_raw", { inputSchema: { text: z.string() } }, async ({ text }) =>
    reply(brief(await memory.add([{ role: "user", content: text }], { userId, infer: false }))),
  );
}
await server.connect(new StdioServerTransport());

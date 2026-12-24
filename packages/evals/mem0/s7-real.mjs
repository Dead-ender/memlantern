// S7, second half: Mem0 with a real model and local embeddings, including a correction.
// Run: MEM0_TELEMETRY=false LLM_BASE_URL=http://localhost:11434/v1 node s7-real.mjs qwen3.5-16k (see ../s6-llm.ts to create it)
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Memory } from "mem0ai/oss";

const model = process.argv[2] ?? "qwen3.5-16k";
const memory = new Memory({
  disableHistory: true,
  llm: {
    provider: "openai",
    config: {
      apiKey: process.env.LLM_API_KEY ?? "none",
      baseURL: process.env.LLM_BASE_URL ?? "http://localhost:11434/v1",
      model,
    },
  },
  embedder: {
    provider: "ollama",
    config: { model: "nomic-embed-text", url: "http://localhost:11434", embeddingDims: 768 },
  },
  vectorStore: {
    provider: "memory",
    config: {
      collectionName: "s7",
      dimension: 768,
      dbPath: join(mkdtempSync(join(tmpdir(), "s7-")), "v.db"),
    },
  },
});
const say = async (content) => {
  const t = performance.now();
  const { results } = await memory.add([{ role: "user", content }], { userId: "tara" });
  const seconds = ((performance.now() - t) / 1000).toFixed(1);
  console.log(
    `add ${seconds}s`,
    results.map((r) => `${r.metadata?.event ?? ""} ${r.memory}`),
  );
};
await say("Hi! I'm Tara, I live in Jaipur and I'm a data engineer.");
await say("Small update: I moved to Pune last month.");
const { results } = await memory.search("Which city does Tara live in?", {
  filters: { user_id: "tara" },
});
console.log(
  "search",
  results.map((r) => `${r.score.toFixed(2)} ${r.memory}`),
);
console.log(results.some((r) => /pune/i.test(r.memory)) ? "S7 PASS" : "S7 FAIL");
process.exit(0);

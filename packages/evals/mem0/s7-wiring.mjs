// S7, first half: does Mem0 use our baseURL and local embedder? The LLM here is a stand-in that always
// returns one fixed fact, so this proves wiring only, not extraction quality.
// Run: MEM0_TELEMETRY=false node s7-wiring.mjs
import { mkdtempSync } from "node:fs";
import http from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Memory } from "mem0ai/oss";

const hits = [];
const server = http.createServer((req, res) => {
  let body = "";
  req.on("data", (chunk) => {
    body += chunk;
  });
  req.on("end", () => {
    hits.push({ url: req.url, chars: body.length });
    const content = JSON.stringify({ memory: [{ id: "0", text: "Lives in Pune" }] });
    const message = { role: "assistant", content };
    res.setHeader("content-type", "application/json");
    res.end(JSON.stringify({ choices: [{ index: 0, finish_reason: "stop", message }] }));
  });
});
await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));

const memory = new Memory({
  disableHistory: true,
  llm: {
    provider: "openai",
    config: {
      apiKey: "stand-in",
      baseURL: `http://127.0.0.1:${server.address().port}/v1`,
      model: "stand-in",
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
await memory.add([{ role: "user", content: "I'm Tara and I live in Pune." }], { userId: "tara" });
const { results } = await memory.search("Which city?", { filters: { user_id: "tara" } });
console.log("found", results[0]?.memory, "| LLM requests", hits);
console.log(results.length === 1 && hits.length === 1 ? "S7 wiring PASS" : "S7 wiring FAIL");
process.exit(0);

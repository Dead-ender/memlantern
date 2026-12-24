// S8: official memory server starts, lists its tools and stores something.
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";

const dir = mkdtempSync(join(tmpdir(), "spike-s8-"));
const file = join(dir, "memory.jsonl");
const entry = new URL(import.meta.resolve("@modelcontextprotocol/server-memory/package.json"));
const pkg = JSON.parse(readFileSync(entry, "utf8"));
const bin = new URL(Object.values(pkg.bin as Record<string, string>)[0] ?? "", entry).pathname;
const client = new Client({ name: "spike", version: "0" });
await client.connect(
  new StdioClientTransport({
    command: process.execPath,
    args: [bin],
    env: { PATH: process.env.PATH ?? "", MEMORY_FILE_PATH: file },
  }),
);
const tools = (await client.listTools()).tools.map((t) => t.name).sort();
console.log("tools", tools);
await client.callTool({
  name: "create_entities",
  arguments: {
    entities: [{ name: "Tara", entityType: "person", observations: ["lives in Pune"] }],
  },
});
const found = JSON.stringify(
  await client.callTool({ name: "search_nodes", arguments: { query: "Pune" } }),
);
console.log("stored in temp file", readFileSync(file, "utf8").includes("Pune"));
console.log("instructions", client.getInstructions() ?? "(none)");
console.log(tools.length === 9 && found.includes("Tara") ? "S8 PASS" : "S8 FAIL");
await client.close();
rmSync(dir, { recursive: true });

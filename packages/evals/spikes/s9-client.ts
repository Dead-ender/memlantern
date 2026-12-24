// S9: McpServer + Client over stdio and in memory, with structuredContent.
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { build } from "./s9-server.ts";

async function check(client: Client, label: string): Promise<boolean> {
  const ok = await client.callTool({ name: "echo", arguments: { text: "hi" } });
  const bad = await client.callTool({ name: "echo", arguments: { text: "" } }).catch((e) => ({
    thrown: String(e),
  }));
  console.log(
    label,
    "structured",
    ok.structuredContent,
    "| invalid input ->",
    JSON.stringify(bad).slice(0, 160),
  );
  await client.close();
  return (ok.structuredContent as { text?: string } | undefined)?.text === "hi";
}
const [a, b] = InMemoryTransport.createLinkedPair();
await build().connect(a);
const mem = new Client({ name: "c", version: "0" });
await mem.connect(b);
const stdio = new Client({ name: "c", version: "0" });
await stdio.connect(
  new StdioClientTransport({
    command: process.execPath,
    args: [new URL("./s9-server.ts", import.meta.url).pathname],
  }),
);
const results = [await check(mem, "memory"), await check(stdio, "stdio")];
console.log(results.every(Boolean) ? "S9 PASS" : "S9 FAIL");

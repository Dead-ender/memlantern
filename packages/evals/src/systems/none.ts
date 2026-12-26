import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { System } from "./types.ts";

/** No memory at all: a server without tools. The lower bound. */
export const none: System = {
  id: "none",
  version: "-",
  reads: [],
  accounts: true,
  async open() {
    const server = new McpServer({ name: "none", version: "0" });
    const client = new Client({ name: "memlantern-evals", version: "0" });
    const [a, b] = InMemoryTransport.createLinkedPair();
    await Promise.all([server.connect(a), client.connect(b)]);
    return client;
  },
};

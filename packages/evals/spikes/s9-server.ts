import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";

export function build(): McpServer {
  const server = new McpServer({ name: "spike", version: "0" }, { instructions: "spike server" });
  server.registerTool(
    "echo",
    {
      description: "Echo text",
      inputSchema: { text: z.string().min(1) },
      outputSchema: { text: z.string() },
      annotations: { readOnlyHint: true },
    },
    async ({ text }) => ({ content: [{ type: "text", text }], structuredContent: { text } }),
  );
  return server;
}
if (import.meta.main) await build().connect(new StdioServerTransport());

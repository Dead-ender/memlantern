import { mkdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";

/** Learning from a long conversation with a local model takes minutes. */
const CALL_TIMEOUT_MS = 20 * 60_000;

const clock = fileURLToPath(new URL("../clock.ts", import.meta.url));

/** Starts a server with only the environment it is given, so that no setting of this computer leaks in. */
export async function spawnServer(
  args: string[],
  home: string,
  env: Record<string, string>,
  at?: string,
): Promise<Client> {
  mkdirSync(home, { recursive: true });
  const client = new Client({ name: "memlantern-evals", version: "0" });
  const transport = new StdioClientTransport({
    command: process.execPath,
    args: at ? ["--import", clock, ...args] : args,
    env: { PATH: process.env.PATH ?? "", HOME: home, ...(at ? { EVAL_CLOCK: at } : {}), ...env },
    stderr: "pipe",
  });
  let stderr = "";
  transport.stderr?.on("data", (chunk) => {
    stderr = (stderr + chunk).slice(-2000);
  });
  try {
    await client.connect(transport);
  } catch (error) {
    await client.close().catch(() => undefined);
    const last = stderr.trim().split("\n").slice(-3).join(" | ");
    throw new Error(`Server did not start: ${last || (error as Error).message}`);
  }
  return client;
}

export async function callTool(
  client: Client,
  name: string,
  args: Record<string, unknown>,
): Promise<{ text: string; data: unknown; error: boolean }> {
  const result = (await client.callTool({ name, arguments: args }, undefined, {
    timeout: CALL_TIMEOUT_MS,
  })) as CallToolResult;
  return {
    text: result.content.map((item) => (item.type === "text" ? item.text : "")).join("\n"),
    data: result.structuredContent,
    error: result.isError ?? false,
  };
}

/** For calls that the harness itself needs: a failure must not look like an empty answer. */
export async function mustCall(client: Client, name: string, args: Record<string, unknown>) {
  const result = await callTool(client, name, args);
  if (result.error) throw new Error(`${name} failed: ${result.text.slice(0, 300)}`);
  return result;
}

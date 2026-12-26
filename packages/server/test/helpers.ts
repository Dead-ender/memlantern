import { Engine, type EngineOptions, SqliteStore } from "@memlantern/core";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import { fakeEmbedder } from "../../core/test/fakes.ts";
import { createServer } from "../src/server.ts";

export async function makeEngine(options: Partial<EngineOptions> = {}): Promise<Engine> {
  const embedder = fakeEmbedder();
  const store = new SqliteStore(":memory:");
  await store.open({ embedModel: embedder.id, embedDim: embedder.dim });
  return new Engine({
    store,
    embedder,
    owner: "local",
    namespace: "default",
    similarMin: 0.3,
    ...options,
  });
}

export async function connect(
  getEngine: () => Promise<Engine>,
  log: string[] = [],
): Promise<Client> {
  const [a, b] = InMemoryTransport.createLinkedPair();
  await createServer(getEngine, (line) => log.push(line)).connect(a);
  const client = new Client({ name: "test", version: "0" });
  await client.connect(b);
  return client;
}

export const text = (result: unknown) =>
  (result as CallToolResult).content.map((c) => (c.type === "text" ? c.text : "")).join("\n");

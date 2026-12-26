import { spawn } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { afterEach, beforeEach, expect, test } from "vitest";
import { tracesUrl } from "../src/tracing.ts";

const CLI = fileURLToPath(new URL("../src/cli.ts", import.meta.url));
let dir: string;
let fake: Server;
let base: string;
/** Bodies that arrived at /v1/traces. */
let received: string[];
let answer: (path: string) => boolean;
beforeEach(async () => {
  dir = mkdtempSync(join(tmpdir(), "tracing-"));
  received = [];
  answer = () => true;
  // Plays the embedding server and the collector.
  fake = createServer(async (req, res) => {
    const chunks: Buffer[] = [];
    for await (const chunk of req) chunks.push(chunk as Buffer);
    const body = Buffer.concat(chunks).toString("utf8");
    if (!answer(req.url ?? "")) return;
    if (req.url === "/v1/traces") {
      received.push(body);
      res.end("{}");
      return;
    }
    const { input = ["x"] } = JSON.parse(body);
    res.end(JSON.stringify({ embeddings: input.map(() => [1, 2, 3]) }));
  });
  await new Promise<void>((done) => fake.listen(0, "127.0.0.1", done));
  base = `http://127.0.0.1:${(fake.address() as AddressInfo).port}`;
});
afterEach(() => {
  fake.closeAllConnections();
  fake.close();
  rmSync(dir, { recursive: true, force: true });
});
const env = (extra: Record<string, string>) => ({
  PATH: process.env.PATH ?? "",
  HOME: dir,
  MEMLANTERN_RERANK: "none",
  MEMLANTERN_EMBED: "ollama",
  MEMLANTERN_EMBED_URL: base,
  ...extra,
});
async function use(extra: Record<string, string>) {
  const client = new Client({ name: "t", version: "0" });
  await client.connect(
    new StdioClientTransport({
      command: process.execPath,
      args: [CLI],
      env: env(extra),
      stderr: "ignore",
    }),
  );
  const call = (name: string, args: object) =>
    client.callTool({ name, arguments: args as Record<string, unknown> });
  await call("remember", { subject: "Quixotina", fact: "lives in Zanzibarland" });
  await call("recall", { query: "Where is Quixotina from?" });
  await call("remember", { subject: "Quixotina", fact: "password: Tiger@99" });
  const started = performance.now();
  await client.close();
  return performance.now() - started;
}

test("the address works with and without the path, and tracing is off without it", () => {
  const url = (value: string) => tracesUrl({ OTEL_EXPORTER_OTLP_ENDPOINT: value });
  expect(url("http://x:4318")).toBe("http://x:4318/v1/traces");
  expect(url("http://x:4318/")).toBe("http://x:4318/v1/traces");
  expect(url("http://x:6006/v1/traces")).toBe("http://x:6006/v1/traces");
  expect(url(" ")).toBeUndefined();
  expect(tracesUrl({})).toBeUndefined();
  expect(tracesUrl({ OTEL_EXPORTER_OTLP_TRACES_ENDPOINT: "http://y/z" })).toBe("http://y/z");
});

test("steps arrive with their order and duration, and without a word of the user", async () => {
  await use({ OTEL_EXPORTER_OTLP_ENDPOINT: base });
  const all = received.join("\n");
  expect(all).not.toMatch(/Quixotina|Zanzibarland|Tiger|password/i);
  expect(all).not.toContain(dir);
  expect(all).toContain('"service.version"');
  const spans = received.flatMap((body) =>
    JSON.parse(body).resourceSpans.flatMap((r: { scopeSpans: { spans: object[] }[] }) =>
      r.scopeSpans.flatMap((s) => s.spans),
    ),
  ) as { name: string; spanId: string; parentSpanId?: string; status: { code?: number } }[];
  const recall = spans.find((span) => span.name === "recall");
  expect(spans.map((span) => span.name).sort()).toEqual([
    "embed",
    "embed",
    "embed",
    "quotes",
    "recall",
    "remember",
    "remember",
  ]);
  expect(spans.some((s) => s.name === "embed" && s.parentSpanId === recall?.spanId)).toBe(true);
  expect(spans.filter((span) => span.status.code === 2)).toHaveLength(1);
});

test("nothing is sent without the setting", async () => {
  await use({});
  expect(received).toEqual([]);
});

test("a collector that never answers does not keep the server from stopping", async () => {
  answer = (path) => path !== "/v1/traces";
  const child = spawn(process.execPath, [CLI], { env: env({ OTEL_EXPORTER_OTLP_ENDPOINT: base }) });
  await new Promise<void>((ready) => {
    child.stderr.on("data", (chunk) => String(chunk).includes("traces are on") && ready());
  });
  // The model is loaded at the start, which is a step to report.
  await new Promise((done) => setTimeout(done, 300));
  const started = performance.now();
  child.stdin.end();
  expect(await new Promise((done) => child.on("close", done))).toBe(0);
  expect(performance.now() - started).toBeLessThan(4000);
});

test("an unusable address is reported, and the server works", async () => {
  const child = spawn(process.execPath, [CLI], {
    env: env({ OTEL_EXPORTER_OTLP_ENDPOINT: "nonsense" }),
  });
  let err = "";
  child.stderr.on("data", (chunk) => {
    err += chunk;
  });
  child.stdin.end();
  expect(await new Promise((done) => child.on("close", done))).toBe(0);
  expect(err).toMatch(/traces are off/);
});

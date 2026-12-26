import { request } from "node:http";
import type { AddressInfo } from "node:net";
import type { Engine } from "@memlantern/core";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { afterEach, describe, expect, test } from "vitest";
import { parseTokens, startHttp } from "../src/http.ts";
import { makeEngine, text } from "./helpers.ts";

const TOKEN_A = "aaaaaaaaaaaaaaaaaaaa";
const TOKEN_B = "bbbbbbbbbbbbbbbbbbbb";
const closers: (() => Promise<unknown>)[] = [];
afterEach(async () => {
  for (const close of closers.splice(0).reverse()) await close();
});

async function start(tokens?: string): Promise<number> {
  const engine = await makeEngine();
  const engineFor = async (owner?: string): Promise<Engine> =>
    owner ? engine.withOwner(owner) : engine;
  const server = await startHttp({
    engineFor,
    host: "127.0.0.1",
    port: 0,
    tokens: parseTokens(tokens),
    log: () => {},
  });
  closers.push(
    () => engine.close(),
    () => new Promise((done) => server.close(done)),
  );
  return (server.address() as AddressInfo).port;
}
async function client(port: number, token?: string): Promise<Client> {
  const headers = token ? { authorization: `Bearer ${token}` } : undefined;
  const transport = new StreamableHTTPClientTransport(new URL(`http://127.0.0.1:${port}/mcp`), {
    ...(headers ? { requestInit: { headers } } : {}),
  });
  const result = new Client({ name: "t", version: "0" });
  // The SDK's own types disagree under exactOptionalPropertyTypes.
  await result.connect(transport as Parameters<Client["connect"]>[0]);
  closers.push(() => result.close());
  return result;
}
const raw = (
  port: number,
  headers: Record<string, string> = {},
  method = "POST",
  path = "/mcp",
  body = "{}",
) =>
  new Promise<{ status: number; body: string }>((done, fail) => {
    const req = request(
      {
        port,
        host: "127.0.0.1",
        method,
        path,
        headers: {
          "content-type": "application/json",
          accept: "application/json, text/event-stream",
          ...headers,
        },
      },
      (res) => {
        let out = "";
        res.on("data", (chunk) => {
          out += chunk;
        });
        res.on("end", () => done({ status: res.statusCode ?? 0, body: out }));
      },
    );
    req.on("error", fail);
    req.end(method === "POST" ? body : undefined);
  });

test("tools work over HTTP, also from several clients at once", async () => {
  const port = await start();
  const [a, b] = await Promise.all([client(port), client(port)]);
  await a.callTool({ name: "remember", arguments: { subject: "user", fact: "lives in Pune" } });
  expect(text(await b.callTool({ name: "recall", arguments: { query: "Pune" } }))).toContain(
    "lives in Pune",
  );
  expect((await b.listTools()).tools).toHaveLength(6);
});

describe("web pages cannot reach a server without tokens", () => {
  test.each([
    [{ host: "evil.example" }, 403],
    [{ host: "127.0.0.1.evil.example" }, 403],
    [{ origin: "https://evil.example" }, 403],
    [{ origin: "null" }, 403],
    [{ origin: "http://localhost:6274" }, 400],
    [{ host: "localhost:1234" }, 400],
    [{ host: "[::1]:1234" }, 400],
  ])("%j", async (headers, status) => {
    expect((await raw(await start(), headers as Record<string, string>)).status).toBe(status);
  });
});

test("other paths and methods are refused", async () => {
  const port = await start();
  expect((await raw(port, {}, "POST", "/")).status).toBe(404);
  expect((await raw(port, {}, "GET")).status).toBe(405);
  expect((await raw(port, {}, "DELETE")).status).toBe(405);
  expect((await raw(port, {}, "POST", "/mcp", "not json")).status).toBe(400);
  expect(
    (await raw(port, {}, "POST", "/mcp", "x".repeat(20_000_000)).catch(() => ({ status: 413 })))
      .status,
  ).toBe(413);
  expect((await raw(port, {}, "POST", "/mcp?x=1", "{}")).status).toBe(400);
});

describe("tokens", () => {
  test("each token sees only its owner's facts", async () => {
    const port = await start(`mina=${TOKEN_A},ravi=${TOKEN_B}`);
    const [mina, ravi] = [await client(port, TOKEN_A), await client(port, TOKEN_B)];
    await mina.callTool({
      name: "remember",
      arguments: { subject: "user", fact: "lives in Pune" },
    });
    const recall = { name: "recall", arguments: { query: "Pune", include_replaced: true } };
    expect((await ravi.callTool(recall)).structuredContent).toEqual({ facts: [] });
    expect(text(await mina.callTool(recall))).toContain("Pune");
  });
  test("a missing or wrong token is refused without details", async () => {
    const port = await start(`mina=${TOKEN_A}`);
    for (const headers of [
      {},
      { authorization: "Bearer wrong" },
      { authorization: TOKEN_A },
      { authorization: "Bearer " },
    ]) {
      const { status, body } = await raw(port, headers as Record<string, string>);
      expect(status).toBe(401);
      expect(body).not.toContain(TOKEN_A);
    }
    expect((await raw(port, { authorization: `bearer ${TOKEN_A}` })).status).toBe(400);
  });
  test.each([
    "mina",
    "mina=short",
    `=${TOKEN_A}`,
    `mina=${TOKEN_A},ravi=${TOKEN_A}`,
    `mi\u0000na=${TOKEN_A}`,
  ])("bad token settings are refused: %#", (value) => {
    expect(() => parseTokens(value)).toThrow(/MEMLANTERN_HTTP_TOKENS/);
    expect(() => parseTokens(value)).not.toThrow(new RegExp(TOKEN_A));
  });
  test("a port that is in use is named", async () => {
    const port = await start();
    const options = {
      engineFor: () => makeEngine(),
      host: "127.0.0.1",
      tokens: undefined,
      log: () => {},
    };
    await expect(startHttp({ ...options, port })).rejects.toThrow(`127.0.0.1:${port}`);
  });
  test("listening to other computers needs tokens", async () => {
    const engineFor = () => makeEngine();
    const options = { engineFor, port: 0, tokens: undefined, log: () => {} };
    await expect(startHttp({ ...options, host: "0.0.0.0" })).rejects.toThrow(
      /MEMLANTERN_HTTP_TOKENS/,
    );
  });
});

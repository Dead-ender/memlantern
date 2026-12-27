import { spawn } from "node:child_process";
import { once } from "node:events";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createStore, LlmClient, loadConfig, SqliteStore, VERSION } from "@memlantern/core";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test, vi } from "vitest";
import { servePglite, startPglite } from "../../core/test/store/pglite.ts";
import packageJson from "../package.json" with { type: "json" };
import serverJson from "../server.json" with { type: "json" };

const CLI = new URL("../src/cli.ts", import.meta.url).pathname;
const EMBEDDER = { embedModel: "local:Xenova/bge-small-en-v1.5:q8", embedDim: 384 };
const scope = { owner: "local", namespace: "default" };
let dir: string;
let db: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "cli-"));
  db = join(dir, "memory.db");
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

function run(args: string[], input = "", env: Record<string, string> = {}) {
  return new Promise<{ code: number | null; out: string; err: string }>((done) => {
    // An unreachable model server: no test may load or download a model.
    const child = spawn(process.execPath, [CLI, ...args], {
      env: {
        PATH: process.env.PATH ?? "",
        HOME: dir,
        MEMLANTERN_DB: db,
        MEMLANTERN_RERANK: "none",
        ...env,
      },
    });
    let out = "";
    let err = "";
    child.stdout.on("data", (chunk) => {
      out += chunk;
    });
    child.stderr.on("data", (chunk) => {
      err += chunk;
    });
    child.on("close", (code) => done({ code, out, err }));
    child.stdin.end(input);
  });
}
const OFF = { MEMLANTERN_EMBED: "ollama", MEMLANTERN_EMBED_URL: "http://127.0.0.1:9" };

async function seed() {
  const store = new SqliteStore(db);
  await store.open(EMBEDDER);
  const vector = new Float32Array(384).fill(0.1);
  const add = (body: string) =>
    store.addFact(scope, { subject: "user", body, kind: "attribute", origin: "stated" }, vector);
  const gone = await add("lives in Quixotropolis");
  await add("likes tea");
  await store.forgetFact(scope, gone.id, "asked");
  await store.close();
}

test("the version is the same everywhere", async () => {
  expect(packageJson.version).toBe(VERSION);
  expect((await run(["--version"])).out.trim()).toBe(VERSION);
});

test("the entry for the MCP Registry describes the package on npm", () => {
  expect(serverJson.name).toBe(packageJson.mcpName);
  expect(serverJson.version).toBe(VERSION);
  expect(serverJson.packages).toEqual([
    {
      registryType: "npm",
      identifier: packageJson.name,
      version: VERSION,
      transport: { type: "stdio" },
    },
  ]);
  // The registry refuses longer ones.
  expect(serverJson.description.length).toBeLessThanOrEqual(100);
});
test("help lists commands and options", async () => {
  const { code, out } = await run(["--help"]);
  expect(code).toBe(0);
  for (const word of ["export", "purge", "--db", "--namespace", "--http", "--rerank"])
    expect(out).toContain(word);
});
test.each([
  [["fly"]],
  [["--fly"]],
  [["--rerank", "maybe"]],
  [["--namespace", " "]],
  [["export", "extra"]],
  [["--port", "99999", "--http"]],
  [["--all"]],
])("a mistake is explained on stderr: %j", async (args) => {
  const { code, out, err } = await run(args);
  expect(code).toBe(2);
  expect(out).toBe("");
  expect(err.length).toBeGreaterThan(10);
  expect(err).not.toMatch(/\n\s+at /);
});

const message = (id: number, method: string, params: object) =>
  `${JSON.stringify({ jsonrpc: "2.0", id, method, params })}\n`;
const hello = message(1, "initialize", {
  protocolVersion: "2025-06-18",
  capabilities: {},
  clientInfo: { name: "t", version: "0" },
});

describe("stdio", () => {
  test("stdout carries only JSON-RPC, calls finish after stdin closes, and the server exits", async () => {
    const input = `${hello}${message(2, "tools/list", {})}not json\n${message(3, "tools/call", { name: "recall", arguments: { query: "x" } })}`;
    const { code, out, err } = await run([], input, OFF);
    const lines = out
      .trim()
      .split("\n")
      .map((line) => JSON.parse(line));
    expect(lines.every((line) => line.jsonrpc === "2.0")).toBe(true);
    expect(
      lines
        .map((line) => line.id)
        .filter((id) => id !== undefined)
        .sort(),
    ).toEqual([1, 2, 3]);
    expect(lines.find((line) => line.id === 3).result.content[0].text).toMatch(/Is it running/);
    expect(code).toBe(0);
    expect(err).not.toMatch(/\n\s+at /);
  });
});

/** Stands in for Ollama, and takes a moment to answer. */
async function slowOllama(port = 0): Promise<{ server: Server; port: number }> {
  const server = createServer((request, response) => {
    request.resume().on("end", () => {
      setTimeout(() => {
        response.setHeader("content-type", "application/json");
        response.end(JSON.stringify({ embeddings: [[1, 2, 3]] }));
      }, 150);
    });
  });
  server.listen(port, "127.0.0.1");
  await once(server, "listening");
  return { server, port: (server.address() as AddressInfo).port };
}

describe("with an embedding server", () => {
  const recall = (id: number) =>
    message(id, "tools/call", { name: "recall", arguments: { query: "x" } });
  const env = (port: number) => ({
    MEMLANTERN_EMBED: "ollama",
    MEMLANTERN_EMBED_URL: `http://127.0.0.1:${port}`,
  });

  test("a call that is still running when stdin closes gets its answer", async () => {
    const { server, port } = await slowOllama();
    const { code, out } = await run([], `${hello}${recall(2)}`, env(port));
    server.close();
    const answer = out
      .trim()
      .split("\n")
      .map((line) => JSON.parse(line))
      .find((line) => line.id === 2);
    expect(answer?.result.structuredContent).toEqual({ facts: [] });
    expect(code).toBe(0);
  });
  test("works again when the embedding server comes back", async () => {
    const first = await slowOllama();
    await new Promise((done) => first.server.close(done));
    const child = spawn(process.execPath, [CLI], {
      env: {
        PATH: process.env.PATH ?? "",
        HOME: dir,
        MEMLANTERN_DB: db,
        MEMLANTERN_RERANK: "none",
        ...env(first.port),
      },
    });
    let out = "";
    child.stdout.on("data", (chunk) => {
      out += chunk;
    });
    const answered = (id: number) =>
      vi.waitUntil(() => out.includes(`"id":${id}`), { timeout: 5000 });
    child.stdin.write(`${hello}${recall(2)}`);
    await answered(2);
    expect(out).toMatch(/Is it running/);
    const { server } = await slowOllama(first.port);
    child.stdin.write(recall(3));
    await answered(3);
    expect(out).toContain('"structuredContent":{"facts":[]}');
    child.stdin.end();
    await once(child, "close");
    server.close();
  });
});

describe("export and purge", () => {
  test("export prints JSON, with forgotten facts only for --all, and needs no model", async () => {
    await seed();
    const some = JSON.parse((await run(["export"], "", OFF)).out);
    expect(some.facts.map((f: { fact: string }) => f.fact)).toEqual(["likes tea"]);
    const all = JSON.parse((await run(["export", "--all"], "", OFF)).out);
    expect(all.facts.map((f: { state: string }) => f.state)).toEqual(["forgotten", "current"]);
  });
  test("export stops quietly when nobody reads its output", async () => {
    await seed();
    const child = spawn(process.execPath, [CLI, "export"], {
      env: {
        PATH: process.env.PATH ?? "",
        HOME: dir,
        MEMLANTERN_DB: db,
        MEMLANTERN_RERANK: "none",
      },
    });
    child.stdout.destroy();
    let err = "";
    child.stderr.on("data", (chunk) => {
      err += chunk;
    });
    await new Promise((done) => child.on("close", done));
    expect(err).not.toContain("EPIPE");
  });
  test("without a database there is a clear error, and none is created", async () => {
    for (const command of ["export", "purge"]) {
      const { code, err } = await run([command, "--yes"].slice(0, command === "purge" ? 2 : 1));
      expect(code).toBe(1);
      expect(err).toContain(db);
    }
    expect(existsSync(db)).toBe(false);
  });
  test("purge asks first, then deletes for good and clears the LLM cache", async () => {
    await seed();
    const stateDir = join(dir, ".memlantern", "llm");
    const llm = new LlmClient(
      {
        baseUrl: "http://localhost:1/v1",
        apiKey: undefined,
        models: ["m"],
        rpm: null,
        maxRequestsPerDay: null,
        maxUsd: 0,
        stateDir,
        timeoutMs: 1000,
      },
      {
        fetch: async () => Response.json({ choices: [{ message: { content: "Quixotropolis" } }] }),
      },
    );
    await llm.chat({ messages: [{ role: "user", content: "x" }] });
    llm.close();

    const refused = await run(["purge"], "no\n");
    expect(refused.code).toBe(1);
    expect(readFileSync(db, "latin1")).toContain("Quixotropolis");
    const { code, err } = await run(["purge", "--yes"]);
    expect(code).toBe(0);
    expect(err).toContain("1");
    expect(readFileSync(db, "latin1")).not.toContain("Quixotropolis");
    expect(readFileSync(join(stateDir, "llm.db"), "latin1")).not.toContain("Quixotropolis");
  });
});

describe("with Postgres", () => {
  let lite: Awaited<ReturnType<typeof startPglite>>["lite"];
  let server: Awaited<ReturnType<typeof servePglite>>;
  let env: Record<string, string>;
  beforeAll(async () => {
    ({ lite } = await startPglite());
    server = await servePglite(lite);
    env = {
      MEMLANTERN_STORE: "postgres",
      MEMLANTERN_PG_URL: `postgres://postgres:s3cretWord@${server.getServerConn()}/postgres`,
    };
  });
  afterAll(async () => {
    await server.stop();
    await lite.close();
  });

  test("export and purge work, and never show the address", async () => {
    const empty = await run(["export"], "", env);
    expect(empty.code).toBe(1);
    expect(empty.err).toMatch(/no memory yet/);

    const store = createStore(loadConfig({ HOME: dir, ...env }));
    await store.open(EMBEDDER);
    const vector = new Float32Array(384).fill(0.1);
    const add = (body: string) =>
      store.addFact(scope, { subject: "user", body, kind: "attribute", origin: "stated" }, vector);
    const gone = await add("lives in Quixotropolis");
    await add("likes tea");
    await store.forgetFact(scope, gone.id, "asked");
    await store.close();

    const shown = JSON.parse((await run(["export"], "", env)).out);
    expect(shown.facts).toMatchObject([{ fact: "likes tea" }]);
    expect(JSON.parse((await run(["export", "--all"], "", env)).out).facts).toHaveLength(2);
    const purged = await run(["purge", "--yes"], "", env);
    expect(purged).toMatchObject({ code: 0 });
    expect(purged.err).toMatch(/Deleted 1 forgotten fact in namespace "default" of the Postgres/);
    expect(purged.err).not.toContain("s3cretWord");
    expect(JSON.parse((await run(["export", "--all"], "", env)).out).facts).toHaveLength(1);
    expect(existsSync(db)).toBe(false);
  });

  test("a server that cannot be reached is an error an agent can read", async () => {
    const far = { ...env, MEMLANTERN_PG_URL: "postgres://me:s3cretWord@127.0.0.1:1/x" };
    const { code, err } = await run(["export"], "", far);
    expect(code).toBe(1);
    expect(err).toMatch(/Postgres server cannot be reached/);
    expect(err).not.toContain("s3cretWord");
  });
});

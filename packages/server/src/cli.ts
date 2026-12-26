#!/usr/bin/env node
import type { AddressInfo } from "node:net";
import { createInterface } from "node:readline/promises";
import { parseArgs } from "node:util";
import {
  type Config,
  ConfigError,
  type Engine,
  loadConfig,
  openAdmin,
  openEngine,
  safeMessage,
  VERSION,
} from "@memlantern/core";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import type { JSONRPCMessage, RequestId } from "@modelcontextprotocol/sdk/types.js";
import { parseTokens, startHttp } from "./http.ts";
import { createServer, toOutput } from "./server.ts";
import { startTracing, tracesUrl } from "./tracing.ts";

const HELP = `memlantern ${VERSION}: long-term memory for AI agents, as an MCP server

Usage:
  memlantern [options]          Start the server. MCP clients run this themselves.
  memlantern export [--all]     Print the stored facts as JSON. With --all: also forgotten facts and all sessions.
  memlantern purge [--yes]      Delete forgotten facts for good. Asks first, unless --yes is given.

Options:
  --db <file>          Database file of SQLite. Default: ~/.memlantern/memory.db
  --namespace <name>   Keeps separate memories apart, for example per project. Default: default
  --store <kind>       sqlite or postgres. Postgres also needs MEMLANTERN_PG_URL. Default: sqlite
  --embed <kind>       local, ollama or openai. Default: local
  --rerank <kind>      none, cross-encoder or llm. Default: cross-encoder
  --http               Serve over HTTP at /mcp instead of stdin and stdout
  --host <address>     Address for --http. Default: 127.0.0.1. Others need MEMLANTERN_HTTP_TOKENS
  --port <number>      Port for --http. Default: 7337
  -h, --help           Show this text
  -v, --version        Show the version

All settings can also be environment variables. See the README.
`;

/** Options that stand for an environment variable. */
const SETTINGS = {
  store: "MEMLANTERN_STORE",
  db: "MEMLANTERN_DB",
  namespace: "MEMLANTERN_NAMESPACE",
  embed: "MEMLANTERN_EMBED",
  rerank: "MEMLANTERN_RERANK",
} as const;
const DEFAULT_PORT = 7337;
/** How long running calls may take after the client is gone. An interrupted ingest can be repeated. */
const FINISH_MS = 10_000;

class UsageError extends Error {}

const log = (line: string) => process.stderr.write(`memlantern: ${line}\n`);

function readArgs(argv: string[]) {
  const text = { type: "string" } as const;
  const flag = { type: "boolean" } as const;
  const parse = () =>
    parseArgs({
      args: argv,
      allowPositionals: true,
      options: {
        store: text,
        db: text,
        namespace: text,
        embed: text,
        rerank: text,
        http: flag,
        host: text,
        port: text,
        all: flag,
        yes: flag,
        help: { ...flag, short: "h" },
        version: { ...flag, short: "v" },
      },
    });
  let parsed: ReturnType<typeof parse>;
  try {
    parsed = parse();
  } catch (error) {
    throw new UsageError(error instanceof Error ? error.message : "Unknown option");
  }
  const { values, positionals } = parsed;
  const [command = "serve", ...rest] = positionals;
  if (!["serve", "export", "purge"].includes(command))
    throw new UsageError(`Unknown command: ${command}`);
  if (rest.length > 0) throw new UsageError(`Unexpected: ${rest.join(" ")}`);
  for (const [name, value] of Object.entries(values)) {
    if (typeof value === "string" && value.trim() === "")
      throw new UsageError(`--${name} needs a value`);
  }
  if (values.all && command !== "export")
    throw new UsageError("--all belongs to the export command");
  if (values.yes && command !== "purge") throw new UsageError("--yes belongs to the purge command");
  if (values.http && command !== "serve")
    throw new UsageError("--http starts the server and takes no command");
  if ((values.host || values.port) && !values.http)
    throw new UsageError("--host and --port need --http");
  const port = Number(values.port ?? DEFAULT_PORT);
  if (!Number.isInteger(port) || port < 0 || port > 65_535)
    throw new UsageError("--port must be 0 to 65535");
  return { command, values, port };
}

/** Opens the engine when it is first needed. If that fails, the next call tries again. */
function lazyEngine(config: Config) {
  let opening: Promise<Engine> | undefined;
  const get = () => {
    opening ??= openEngine(config, log).catch((error) => {
      opening = undefined;
      throw error;
    });
    return opening;
  };
  return {
    get,
    warmUp: () => {
      get()
        .then((engine) => engine.warmUp())
        .catch((error) => log(explain(error)));
    },
    close: async () => {
      const engine = await opening?.catch(() => undefined);
      await engine?.close();
    },
  };
}

const explain = (error: unknown) =>
  error instanceof UsageError
    ? error.message
    : (safeMessage(error) ??
      `Unexpected problem (${error instanceof Error ? error.name : "Error"})`);

async function serve(
  config: Config,
  http: { host: string; port: number } | undefined,
): Promise<void> {
  // In stdio mode stdout belongs to the protocol, so nothing else may print there.
  console.log = console.info = console.debug = console.error;
  const tokens = parseTokens(process.env.MEMLANTERN_HTTP_TOKENS);
  const engine = lazyEngine(config);
  const url = tracesUrl(process.env);
  const stopTracing = url ? await startTracing(url, log) : undefined;

  let stopping = false;
  const stop = async (code: number) => {
    if (stopping) return;
    stopping = true;
    await engine.close().catch(() => undefined);
    await stopTracing?.();
    process.exit(code);
  };
  process.on("SIGINT", () => stop(0));
  process.on("SIGTERM", () => stop(0));

  if (http) {
    const engineFor = async (owner?: string) => {
      const shared = await engine.get();
      return owner === undefined ? shared : shared.withOwner(owner);
    };
    const server = await startHttp({ engineFor, ...http, tokens, log });
    const { address, port, family } = server.address() as AddressInfo;
    log(`listening on http://${family === "IPv6" ? `[${address}]` : address}:${port}/mcp`);
  } else {
    await serveStdio(engine.get, stop);
  }
  engine.warmUp();
}

async function serveStdio(getEngine: () => Promise<Engine>, stop: (code: number) => Promise<void>) {
  const transport = new StdioServerTransport();
  const server = createServer(getEngine, log);
  await server.connect(transport);

  // When the client closes stdin, let the running calls finish, then exit.
  const running = new Set<RequestId>();
  let ended = false;
  const stopIfDone = () => {
    if (ended && running.size === 0) void stop(0);
  };
  const receive = transport.onmessage;
  transport.onmessage = (message: JSONRPCMessage) => {
    if ("method" in message && "id" in message) running.add(message.id);
    if ("method" in message && message.method === "notifications/cancelled") {
      running.delete(message.params?.requestId as RequestId);
    }
    receive?.(message);
  };
  const send = transport.send.bind(transport);
  transport.send = async (message: JSONRPCMessage) => {
    await send(message);
    if (!("method" in message) && message.id !== undefined) running.delete(message.id);
    stopIfDone();
  };
  process.stdin.on("end", () => {
    ended = true;
    setTimeout(() => stop(0), FINISH_MS);
    // Messages that arrived together with the end are handled first.
    setImmediate(stopIfDone);
  });
}

async function exportFacts(config: Config, audit: boolean): Promise<void> {
  const admin = await openAdmin(config);
  try {
    const { facts, links } = await admin.export({ audit });
    const output = {
      exported_at: new Date().toISOString(),
      owner: config.owner,
      namespace: config.namespace,
      facts: facts.map((fact) => ({
        ...toOutput(fact),
        ...(audit ? { forgotten_at: fact.forgottenAt, forgotten_why: fact.forgottenWhy } : {}),
      })),
      links,
    };
    await new Promise<void>((done) => {
      process.stdout.write(`${JSON.stringify(output, null, 2)}\n`, () => done());
    });
  } finally {
    await admin.close();
  }
}

async function purge(config: Config, yes: boolean): Promise<number> {
  const admin = await openAdmin(config);
  try {
    const count = await admin.forgotten();
    const facts = `${count} forgotten ${count === 1 ? "fact" : "facts"}`;
    // The address of a Postgres server can hold a password.
    const place = config.store === "postgres" ? "the Postgres database" : config.db;
    const where = `namespace "${config.namespace}" of ${place}`;
    if (!yes && count > 0) {
      const input = createInterface({ input: process.stdin, output: process.stderr });
      const closed = new Promise<string>((done) => input.once("close", () => done("")));
      const question = `Delete ${facts} in ${where} for good? This cannot be undone. Type yes: `;
      const answer = await Promise.race([input.question(question), closed]);
      input.close();
      if (answer.trim().toLowerCase() !== "yes") {
        log("Nothing was deleted.");
        return 1;
      }
    }
    await admin.purge();
    log(`Deleted ${facts} in ${where}, and the saved LLM answers.`);
    return 0;
  } finally {
    await admin.close();
  }
}

async function main(): Promise<void> {
  // Whoever read the output is gone: `memlantern export | head`, or a client that crashed.
  process.stdout.on("error", () => process.exit(0));
  const { command, values, port } = readArgs(process.argv.slice(2));
  if (values.help) {
    process.stdout.write(HELP);
    return;
  }
  if (values.version) {
    process.stdout.write(`${VERSION}\n`);
    return;
  }
  const env = { ...process.env };
  for (const [option, name] of Object.entries(SETTINGS)) {
    const value = values[option as keyof typeof SETTINGS];
    if (value !== undefined) env[name] = value;
  }
  const config = loadConfig(env);
  if (command === "export") await exportFacts(config, values.all ?? false);
  else if (command === "purge") process.exitCode = await purge(config, values.yes ?? false);
  else await serve(config, values.http ? { host: values.host ?? "127.0.0.1", port } : undefined);
}

main().catch((error) => {
  log(explain(error));
  if (error instanceof UsageError) log("Run memlantern --help to see how to use it.");
  process.exit(error instanceof UsageError || error instanceof ConfigError ? 2 : 1);
});

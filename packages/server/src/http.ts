import { createHash } from "node:crypto";
import { createServer as createHttpServer, type IncomingMessage, type Server } from "node:http";
import { assertScope, ConfigError, type Engine } from "@memlantern/core";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import type { Transport } from "@modelcontextprotocol/sdk/shared/transport.js";
import { createServer, type Log } from "./server.ts";

/** From the hash of a token to its owner, so that the lookup does not reveal how much of a token matched. */
export type Tokens = Map<string, string>;

type Options = {
  engineFor: (owner?: string) => Promise<Engine>;
  host: string;
  port: number;
  tokens: Tokens | undefined;
  log: Log;
};

const PATH = "/mcp";
const MIN_TOKEN_LENGTH = 16;
/** Enough for the longest conversation that `ingest` accepts. */
const MAX_BODY_BYTES = 10 * 1024 * 1024;
const LOOPBACK = new Set(["localhost", "127.0.0.1", "[::1]", "::1"]);

const hash = (token: string) => createHash("sha256").update(token).digest("hex");

/** Reads `owner=token,owner2=token2`. */
export function parseTokens(setting: string | undefined): Tokens | undefined {
  if (!setting?.trim()) return undefined;
  const problem = (text: string) =>
    new ConfigError(
      `MEMLANTERN_HTTP_TOKENS must be a list like owner=token,owner2=token2: ${text}`,
    );
  const tokens: Tokens = new Map();
  for (const pair of setting.split(",")) {
    const at = pair.indexOf("=");
    const [owner, token] = [pair.slice(0, at).trim(), pair.slice(at + 1).trim()];
    if (at < 0) throw problem("an entry has no owner");
    try {
      assertScope({ owner, namespace: "default" });
    } catch {
      throw problem("an owner name is empty or not allowed");
    }
    if (token.length < MIN_TOKEN_LENGTH) {
      throw problem(`every token needs at least ${MIN_TOKEN_LENGTH} characters`);
    }
    if (tokens.has(hash(token))) throw problem("two entries have the same token");
    tokens.set(hash(token), owner);
  }
  return tokens;
}

function hostOf(url: string): string | undefined {
  try {
    return new URL(url).hostname;
  } catch {
    return undefined;
  }
}

/** Stops web pages from using a server on this computer, directly or through a host name they control. */
function isLocalRequest({ headers }: IncomingMessage): boolean {
  if (!LOOPBACK.has(hostOf(`http://${headers.host}`) ?? "")) return false;
  return headers.origin === undefined || LOOPBACK.has(hostOf(headers.origin) ?? "");
}

/** MCP over Streamable HTTP, without sessions: every request stands alone. */
export async function startHttp({ engineFor, host, port, tokens, log }: Options): Promise<Server> {
  if (!tokens && !LOOPBACK.has(host)) {
    throw new ConfigError(
      "Listening for other computers needs MEMLANTERN_HTTP_TOKENS, for example owner=a-long-random-token",
    );
  }
  const http = createHttpServer(async (request, response) => {
    const refuse = (status: number, text: string, headers: Record<string, string> = {}) =>
      response.writeHead(status, { "content-type": "text/plain", ...headers }).end(text);
    try {
      if (request.url?.split("?")[0] !== PATH) return refuse(404, `Not found. Use ${PATH}.`);
      let owner: string | undefined;
      if (tokens) {
        const token = /^bearer\s+(\S+)\s*$/i.exec(request.headers.authorization ?? "")?.[1];
        owner = token === undefined ? undefined : tokens.get(hash(token));
        if (owner === undefined) {
          return refuse(401, "A valid bearer token is needed.", { "www-authenticate": "Bearer" });
        }
      } else if (!isLocalRequest(request)) {
        return refuse(403, "Only programs on this computer may connect.");
      }
      if (request.method !== "POST") return refuse(405, "Use POST.", { allow: "POST" });

      const server = createServer(() => engineFor(owner), log);
      const transport = new StreamableHTTPServerTransport({ maxRequestBodySize: MAX_BODY_BYTES });
      response.on("close", () => {
        server.close().catch(() => undefined);
      });
      await server.connect(transport as Transport);
      await transport.handleRequest(request, response);
    } catch (error) {
      log(`HTTP request failed: ${error instanceof Error ? error.name : "Error"}`);
      if (!response.headersSent) refuse(500, "Internal error.");
      else response.end();
    }
  });
  await new Promise<void>((done, fail) => {
    http.once("error", (error: NodeJS.ErrnoException) => {
      const reason =
        error.code === "EADDRINUSE"
          ? "the port is already in use"
          : (error.code ?? "unknown problem");
      fail(new ConfigError(`Could not listen on ${host}:${port}: ${reason}`));
    });
    http.listen(port, host, () => {
      http.removeAllListeners("error");
      http.on("error", (error) => log(`HTTP server problem: ${error.name}`));
      done();
    });
  });
  return http;
}

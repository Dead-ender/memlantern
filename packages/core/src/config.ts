import { homedir } from "node:os";
import { join } from "node:path";
import { z } from "zod";
import { ConfigError, InvalidScopeError } from "./errors.ts";
import { assertScope } from "./safety/guard.ts";

export type LlmConfig = {
  baseUrl: string;
  apiKey: string | undefined;
  /** Tried in order when fallback is allowed. */
  models: string[];
  /** Requests per minute, or null for no limit. */
  rpm: number | null;
  /** Requests per UTC day, or null for no limit. */
  maxRequestsPerDay: number | null;
  maxUsd: number;
  /** Holds the cache, budget and usage log. */
  stateDir: string;
  timeoutMs: number;
};

const OPENROUTER = "https://openrouter.ai/api/v1";
const HOSTED_RPM = 18;
const HOSTED_REQUESTS_PER_DAY = 950;

const count = z.coerce.number().int().positive();
const retriever = z.enum(["vector", "keyword", "links"]);
const list = (value: string) =>
  value
    .split(",")
    .map((item) => item.trim())
    .filter(Boolean);

const Env = z.object({
  MEMLANTERN_STORE: z.enum(["sqlite", "postgres"]).default("sqlite"),
  MEMLANTERN_DB: z.string().optional(),
  MEMLANTERN_PG_URL: z.string().optional(),
  MEMLANTERN_OWNER: z.string().default("local"),
  MEMLANTERN_NAMESPACE: z.string().default("default"),
  MEMLANTERN_EMBED: z.enum(["local", "ollama", "openai"]).default("local"),
  MEMLANTERN_EMBED_MODEL: z.string().optional(),
  MEMLANTERN_EMBED_URL: z.url({ protocol: /^https?$/ }).optional(),
  MEMLANTERN_EMBED_API_KEY: z.string().optional(),
  MEMLANTERN_MODELS_DIR: z.string().optional(),
  MEMLANTERN_RERANK: z.enum(["none", "cross-encoder", "llm"]).default("cross-encoder"),
  MEMLANTERN_RETRIEVERS: z
    .string()
    .default("vector,keyword,links")
    .transform(list)
    .pipe(z.array(retriever).min(1)),
  LLM_BASE_URL: z.url({ protocol: /^https?$/ }).default(OPENROUTER),
  LLM_API_KEY: z.string().optional(),
  OPENROUTER_API_KEY: z.string().optional(),
  LLM_MODELS: z.string().default("").transform(list),
  LLM_RPM: count.optional(),
  LLM_MAX_REQUESTS_PER_DAY: count.optional(),
  LLM_MAX_USD: z.coerce.number().nonnegative().default(0),
  LLM_TIMEOUT_MS: count.max(3_600_000).default(120_000),
  LLM_STATE_DIR: z.string().optional(),
});

export type Config = {
  store: "sqlite" | "postgres";
  db: string;
  pgUrl: string | undefined;
  owner: string;
  namespace: string;
  embed: "local" | "ollama" | "openai";
  embedModel: string;
  /** Server for `ollama` and `openai` embeddings. */
  embedUrl: string;
  embedApiKey: string | undefined;
  /** Where downloaded local models are kept. */
  modelsDir: string;
  rerank: "none" | "cross-encoder" | "llm";
  retrievers: z.infer<typeof retriever>[];
  /** Holds the LLM cache, also when no model is set now. */
  llmStateDir: string;
  /** Null when no model is set: everything except `ingest` still works. */
  llm: LlmConfig | null;
};

export function isLocalUrl(url: string): boolean {
  const { hostname } = new URL(url);
  return hostname === "localhost" || hostname === "127.0.0.1" || hostname === "[::1]";
}

export function isOpenRouterUrl(url: string): boolean {
  return new URL(url).hostname === "openrouter.ai";
}

/** Reads settings from the environment. Errors name the variable but never show its value. */
export function loadConfig(env: Record<string, string | undefined> = process.env): Config {
  // A blank line such as `LLM_RPM=` in .env means "not set".
  const present = Object.fromEntries(
    Object.entries(env).filter(([, value]) => value !== undefined && value.trim() !== ""),
  );
  const parsed = Env.safeParse(present);
  if (!parsed.success) {
    const names = [...new Set(parsed.error.issues.map((issue) => String(issue.path[0])))];
    throw new ConfigError(`Invalid setting: ${names.join(", ")}`);
  }
  const e = parsed.data;
  const home = env.HOME || homedir();
  const expand = (path: string) => path.replace(/^~(?=\/|$)/, home);

  for (const field of ["OWNER", "NAMESPACE"] as const) {
    try {
      const value = e[`MEMLANTERN_${field}`];
      assertScope({ owner: value, namespace: value });
    } catch (error) {
      if (!(error instanceof InvalidScopeError)) throw error;
      throw new ConfigError(`Invalid setting: MEMLANTERN_${field}`);
    }
  }
  if (e.MEMLANTERN_STORE === "postgres" && !e.MEMLANTERN_PG_URL) {
    throw new ConfigError("MEMLANTERN_STORE=postgres also needs MEMLANTERN_PG_URL");
  }

  const llmStateDir = expand(e.LLM_STATE_DIR ?? join(home, ".memlantern", "llm"));
  return {
    store: e.MEMLANTERN_STORE,
    db: expand(e.MEMLANTERN_DB ?? join(home, ".memlantern", "memory.db")),
    pgUrl: e.MEMLANTERN_PG_URL,
    owner: e.MEMLANTERN_OWNER,
    namespace: e.MEMLANTERN_NAMESPACE,
    embed: e.MEMLANTERN_EMBED,
    ...embedConfig(e),
    modelsDir: expand(e.MEMLANTERN_MODELS_DIR ?? join(home, ".memlantern", "models")),
    rerank: e.MEMLANTERN_RERANK,
    retrievers: [...new Set(e.MEMLANTERN_RETRIEVERS)],
    llmStateDir,
    llm: e.LLM_MODELS.length === 0 ? null : llmConfig(e, llmStateDir),
  };
}

function embedConfig(e: z.infer<typeof Env>) {
  const defaults = {
    local: ["Xenova/bge-small-en-v1.5", ""],
    ollama: ["nomic-embed-text", "http://localhost:11434"],
    openai: [undefined, undefined],
  }[e.MEMLANTERN_EMBED];
  const embedModel = e.MEMLANTERN_EMBED_MODEL ?? defaults[0];
  const embedUrl = (e.MEMLANTERN_EMBED_URL ?? defaults[1])?.replace(/\/+$/, "");
  if (embedModel === undefined || embedUrl === undefined) {
    throw new ConfigError(
      "MEMLANTERN_EMBED=openai also needs MEMLANTERN_EMBED_URL and MEMLANTERN_EMBED_MODEL",
    );
  }
  const { username, password } = new URL(embedUrl || "http://none");
  if (username || password) {
    throw new ConfigError(
      "MEMLANTERN_EMBED_URL must not contain a user name or password; use MEMLANTERN_EMBED_API_KEY",
    );
  }
  const embedApiKey = e.MEMLANTERN_EMBED_API_KEY;
  if (embedApiKey && embedUrl.startsWith("http:") && !isLocalUrl(embedUrl)) {
    throw new ConfigError("MEMLANTERN_EMBED_URL must use https when an API key is set");
  }
  return { embedModel, embedUrl, embedApiKey };
}

function llmConfig(e: z.infer<typeof Env>, stateDir: string): LlmConfig {
  const baseUrl = e.LLM_BASE_URL.replace(/\/+$/, "");
  const { username, password } = new URL(baseUrl);
  if (username || password) {
    throw new ConfigError("LLM_BASE_URL must not contain a user name or password; use LLM_API_KEY");
  }
  const local = isLocalUrl(baseUrl);
  const apiKey = e.LLM_API_KEY ?? (isOpenRouterUrl(baseUrl) ? e.OPENROUTER_API_KEY : undefined);
  if (apiKey && !local && !baseUrl.startsWith("https:")) {
    throw new ConfigError("LLM_BASE_URL must use https when an API key is set");
  }
  return {
    baseUrl,
    apiKey,
    models: e.LLM_MODELS,
    rpm: e.LLM_RPM ?? (local ? null : HOSTED_RPM),
    maxRequestsPerDay: e.LLM_MAX_REQUESTS_PER_DAY ?? (local ? null : HOSTED_REQUESTS_PER_DAY),
    maxUsd: e.LLM_MAX_USD,
    stateDir,
    timeoutMs: e.LLM_TIMEOUT_MS,
  };
}

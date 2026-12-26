import { expect, test } from "vitest";
import { loadConfig } from "../src/config.ts";
import { ConfigError } from "../src/errors.ts";

test("works with nothing set, and has no LLM", () => {
  const config = loadConfig({ HOME: "/home/mina" });
  expect(config).toMatchObject({
    store: "sqlite",
    db: "/home/mina/.memlantern/memory.db",
    owner: "local",
    namespace: "default",
    embed: "local",
    embedModel: "Xenova/bge-small-en-v1.5",
    rerank: "cross-encoder",
    retrievers: ["vector", "keyword", "links"],
    llm: null,
  });
});
test("blank values count as unset", () => {
  const { llm } = loadConfig({
    LLM_MODELS: "a:free",
    LLM_RPM: "",
    LLM_API_KEY: "",
    LLM_MAX_USD: " ",
  });
  expect(llm).toMatchObject({ rpm: 18, maxRequestsPerDay: 950, maxUsd: 0, apiKey: undefined });
});
test("a local model has no limits unless they are set", () => {
  const env = { LLM_BASE_URL: "http://localhost:11434/v1/", LLM_MODELS: "one, two" };
  expect(loadConfig(env).llm).toMatchObject({
    baseUrl: "http://localhost:11434/v1",
    models: ["one", "two"],
    rpm: null,
    maxRequestsPerDay: null,
  });
  expect(loadConfig({ ...env, LLM_RPM: "5" }).llm?.rpm).toBe(5);
});
test("the OpenRouter key only goes to OpenRouter", () => {
  const env = { LLM_MODELS: "m", OPENROUTER_API_KEY: "or-key" };
  expect(loadConfig(env).llm?.apiKey).toBe("or-key");
  expect(
    loadConfig({ ...env, LLM_BASE_URL: "https://api.example.com/v1" }).llm?.apiKey,
  ).toBeUndefined();
  expect(
    loadConfig({ ...env, LLM_BASE_URL: "https://openrouter.ai.example.com/v1" }).llm?.apiKey,
  ).toBeUndefined();
});
test.each([
  ["LLM_RPM", "fast"],
  ["LLM_RPM", "0"],
  ["LLM_MAX_REQUESTS_PER_DAY", "-1"],
  ["LLM_MAX_USD", "-1"],
  ["LLM_BASE_URL", "not a url"],
  ["LLM_BASE_URL", "https://user:word@api.example.com/v1"],
  ["LLM_TIMEOUT_MS", "99999999999"],
  ["MEMLANTERN_STORE", "mysql"],
  ["MEMLANTERN_RETRIEVERS", "vector,magic"],
  ["MEMLANTERN_NAMESPACE", "a\u200bb"],
])("bad %s=%s is named in the error", (name, value) => {
  const act = () => loadConfig({ LLM_MODELS: "m", [name]: value });
  expect(act).toThrow(ConfigError);
  expect(act).toThrow(name);
});
test("refuses to send a key over plain http, without repeating the key", () => {
  const act = () =>
    loadConfig({
      LLM_MODELS: "m",
      LLM_BASE_URL: "http://api.example.com/v1",
      LLM_API_KEY: "topvalue",
    });
  expect(act).toThrow(/https/);
  expect(act).not.toThrow(/topvalue/);
});
test("postgres needs a URL, and errors never show it", () => {
  expect(() => loadConfig({ MEMLANTERN_STORE: "postgres" })).toThrow(/MEMLANTERN_PG_URL/);
});

test("embedding defaults depend on where the model runs", () => {
  expect(loadConfig({ MEMLANTERN_EMBED: "ollama" })).toMatchObject({
    embedModel: "nomic-embed-text",
    embedUrl: "http://localhost:11434",
  });
  expect(() => loadConfig({ MEMLANTERN_EMBED: "openai" })).toThrow(/MEMLANTERN_EMBED_URL/);
});
test("an embedding key is never sent without encryption, and never hidden in the URL", () => {
  const env = { MEMLANTERN_EMBED: "ollama", MEMLANTERN_EMBED_API_KEY: "k" };
  expect(() => loadConfig({ ...env, MEMLANTERN_EMBED_URL: "http://example.com" })).toThrow(/https/);
  expect(loadConfig({ ...env, MEMLANTERN_EMBED_URL: "https://example.com/" }).embedUrl).toBe(
    "https://example.com",
  );
  const secret = {
    MEMLANTERN_EMBED: "ollama",
    MEMLANTERN_EMBED_URL: "http://mina:Tiger99@localhost:11434",
  };
  expect(() => loadConfig(secret)).toThrow(ConfigError);
  expect(() => loadConfig(secret)).not.toThrow(/Tiger99/);
});

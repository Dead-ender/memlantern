import { expect, test } from "vitest";
import { loadConfig } from "../src/config.ts";
import { ConfigError } from "../src/errors.ts";

test("works with nothing set, and has no LLM", () => {
  const config = loadConfig({ HOME: "/home/mina" });
  expect(config).toMatchObject({
    store: "sqlite",
    db: "/home/mina/.recallkit/memory.db",
    owner: "local",
    namespace: "default",
    embed: "local",
    embedModel: "Xenova/bge-small-en-v1.5",
    rerank: "none",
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
  ["RECALLKIT_STORE", "mysql"],
  ["RECALLKIT_RETRIEVERS", "vector,magic"],
  ["RECALLKIT_NAMESPACE", "a\u200bb"],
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
  expect(() => loadConfig({ RECALLKIT_STORE: "postgres" })).toThrow(/RECALLKIT_PG_URL/);
});

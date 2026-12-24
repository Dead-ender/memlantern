import { chmodSync, mkdtempSync, readFileSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, test } from "vitest";
import { z } from "zod";
import type { LlmConfig } from "../../src/config.ts";
import { LlmBudgetError, LlmCostError, LlmError, LlmJsonError } from "../../src/errors.ts";
import { type ChatRequest, LlmClient } from "../../src/llm/client.ts";
import { completeJson } from "../../src/llm/json.ts";
import { llmReranker } from "../../src/rerank/llm.ts";

let dir: string;
let now: number;
let sent: { url: string; at: number; body: Record<string, unknown>; headers: Headers }[];
let replies: (() => Response | Error)[];
const open: LlmClient[] = [];

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "llm-"));
  now = Date.UTC(2026, 11, 24, 10);
  sent = [];
  replies = [];
});
afterEach(() => {
  for (const client of open.splice(0)) client.close();
  rmSync(dir, { recursive: true });
});

const ok =
  (content: string, extra: object = {}) =>
  () =>
    Response.json({
      model: "served",
      choices: [{ finish_reason: "stop", message: { role: "assistant", content } }],
      usage: { prompt_tokens: 3, completion_tokens: 2 },
      ...extra,
    });
const fail =
  (status: number, headers: Record<string, string> = {}) =>
  () =>
    new Response('{"error":{"message":"echo of private text"}}', { status, headers });

function make(config: Partial<LlmConfig> = {}): LlmClient {
  const client = new LlmClient(
    {
      baseUrl: "https://openrouter.ai/api/v1",
      apiKey: "k",
      models: ["a:free"],
      rpm: null,
      maxRequestsPerDay: null,
      maxUsd: 0,
      stateDir: dir,
      timeoutMs: 1000,
      ...config,
    },
    {
      now: () => now,
      sleep: async (ms) => {
        now += ms;
      },
      fetch: async (url, init) => {
        const { body, headers } = init as { body: string; headers: Record<string, string> };
        sent.push({
          url: String(url),
          at: now,
          body: JSON.parse(body),
          headers: new Headers(headers),
        });
        const reply = (replies.shift() ?? ok("default"))();
        if (reply instanceof Error) throw reply;
        return reply;
      },
    },
  );
  open.push(client);
  return client;
}
const ask = (text: string, extra: Partial<ChatRequest> = {}): ChatRequest => ({
  messages: [{ role: "user", content: text }],
  ...extra,
});

test("sends the request and returns the answer", async () => {
  replies = [ok("hello")];
  const answer = await make().chat(
    ask("hi", { temperature: 0, thinking: true, json: true, maxTokens: 9, seed: 17 }),
  );
  expect(answer).toMatchObject({ content: "hello", model: "served", cached: false, toolCalls: [] });
  expect(sent[0]?.url).toBe("https://openrouter.ai/api/v1/chat/completions");
  expect(sent[0]?.headers.get("authorization")).toBe("Bearer k");
  expect(sent[0]?.body).toMatchObject({
    model: "a:free",
    temperature: 0,
    max_tokens: 9,
    seed: 17,
    reasoning_effort: "high",
    response_format: { type: "json_object" },
  });
});
test("thinking off is sent as none, and is left out when not given", async () => {
  const client = make();
  await client.chat(ask("x", { thinking: false }));
  await client.chat(ask("x"));
  expect(sent[0]?.body.reasoning_effort).toBe("none");
  expect(sent[1]?.body).not.toHaveProperty("reasoning_effort");
});
test("returns tool calls even when content is null", async () => {
  const message = {
    role: "assistant",
    content: null,
    tool_calls: [
      { id: "1", type: "function", function: { name: "recall", arguments: '{"query":"city"}' } },
    ],
  };
  replies = [ok("", { choices: [{ finish_reason: "tool_calls", message }] })];
  const answer = await make().chat(ask("x"));
  expect(answer.toolCalls).toEqual([{ id: "1", name: "recall", arguments: '{"query":"city"}' }]);
});

describe("rate limit", () => {
  test("never exceeds the limit in any 60-second window, even in parallel", async () => {
    const client = make({ rpm: 5 });
    await Promise.all(Array.from({ length: 23 }, (_, i) => client.chat(ask(`q${i}`))));
    const times = sent.map((s) => s.at);
    expect(times).toHaveLength(23);
    for (const start of times) {
      expect(times.filter((t) => t >= start && t < start + 60_000).length).toBeLessThanOrEqual(5);
    }
  });
});

test("a clock set back does not stall requests", async () => {
  const client = make({ rpm: 1 });
  await client.chat(ask("1"));
  now -= 3600_000;
  const before = now;
  await client.chat(ask("2"));
  expect(now - before).toBeLessThanOrEqual(60_000);
});

describe("daily budget", () => {
  test("stops at the limit, survives a restart and resets on the next UTC day", async () => {
    const first = make({ maxRequestsPerDay: 2 });
    await first.chat(ask("1"));
    await first.chat(ask("2"));
    await expect(first.chat(ask("3"))).rejects.toThrow(LlmBudgetError);
    await expect(make({ maxRequestsPerDay: 2 }).chat(ask("4"))).rejects.toThrow(LlmBudgetError);
    expect(sent).toHaveLength(2);
    now += 24 * 3600_000;
    await first.chat(ask("5"));
    expect(sent).toHaveLength(3);
  });
  test("two open clients share one budget", async () => {
    const [a, b] = [make({ maxRequestsPerDay: 5 }), make({ maxRequestsPerDay: 5 })];
    const calls = Array.from({ length: 10 }, (_, i) => (i % 2 ? a : b).chat(ask(`q${i}`)));
    const results = await Promise.allSettled(calls);
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(5);
  });
  test("failed attempts count", async () => {
    replies = [fail(500), fail(500), ok("x")];
    const client = make({ maxRequestsPerDay: 3 });
    await client.chat(ask("1"));
    await expect(client.chat(ask("2"))).rejects.toThrow(LlmBudgetError);
  });
});

describe("cache", () => {
  test("a repeated request does not use the network, also after a restart", async () => {
    replies = [ok("first")];
    await make().chat(ask("same"));
    const again = await make().chat(ask("same"));
    expect(again).toMatchObject({ content: "first", cached: true });
    expect(sent).toHaveLength(1);
  });
  test("a different repeat number, setting or model is a real call", async () => {
    const client = make();
    await client.chat(ask("same", { repeat: 1 }));
    await client.chat(ask("same", { repeat: 2 }));
    await client.chat(ask("same", { repeat: 1, temperature: 0.5 }));
    await make({ models: ["b:free"] }).chat(ask("same", { repeat: 1 }));
    expect(sent).toHaveLength(4);
    expect(JSON.stringify(sent[0]?.body)).not.toContain("repeat");
  });
  test("identical requests made at the same time are sent once", async () => {
    const client = make();
    const answers = await Promise.all([1, 2, 3].map(() => client.chat(ask("same"))));
    expect(answers.map((a) => a.content)).toEqual(["default", "default", "default"]);
    expect(sent).toHaveLength(1);
    await Promise.all([1, 2, 3].map((repeat) => client.chat(ask("same", { repeat }))));
    expect(sent).toHaveLength(4);
  });
  test("an empty answer is retried and never cached", async () => {
    replies = [ok(""), ok(" \n"), ok("real")];
    const client = make();
    expect((await client.chat(ask("x"))).content).toBe("real");
    expect((await client.chat(ask("x"))).content).toBe("real");
    expect(sent).toHaveLength(3);
  });
  test("cut-off answers and failures are not cached", async () => {
    replies = [
      ok("half", { choices: [{ finish_reason: "length", message: { content: "half" } }] }),
    ];
    const client = make();
    expect((await client.chat(ask("x"))).finishReason).toBe("length");
    await client.chat(ask("x"));
    expect(sent).toHaveLength(2);
  });
  test("cached answers still work when the budget is used up", async () => {
    const client = make({ maxRequestsPerDay: 1 });
    await client.chat(ask("x"));
    expect((await client.chat(ask("x"))).cached).toBe(true);
  });
});

describe("retries and fallback", () => {
  test("retries 429, waiting as long as the server asks", async () => {
    replies = [fail(429, { "retry-after": "7" }), ok("x")];
    await make().chat(ask("x"));
    expect((sent[1]?.at ?? 0) - (sent[0]?.at ?? 0)).toBeGreaterThanOrEqual(7000);
  });
  test("retries network errors", async () => {
    replies = [() => new TypeError("fetch failed"), ok("x")];
    expect((await make().chat(ask("x"))).content).toBe("x");
  });
  test("HTTP 200 with an error or without choices is a failure", async () => {
    replies = [
      () => Response.json({ error: { code: 502 } }),
      () => Response.json({ choices: [] }),
      () => new Response("<html>"),
    ];
    await expect(make().chat(ask("x"))).rejects.toThrow(LlmError);
    expect(sent).toHaveLength(3);
  });
  test("moves down the chain in order, and only when allowed", async () => {
    replies = [fail(404), ok("from b")];
    const client = make({ models: ["a:free", "b:free"] });
    await client.chat(ask("x"));
    expect(sent.map((s) => s.body.model)).toEqual(["a:free", "b:free"]);
    replies = [fail(404)];
    await expect(client.chat(ask("y", { fallback: false }))).rejects.toThrow(LlmError);
    expect(sent).toHaveLength(3);
  });
  test("a bad key stops at once", async () => {
    replies = [fail(401)];
    await expect(make({ models: ["a:free", "b:free"] }).chat(ask("x"))).rejects.toMatchObject({
      status: 401,
    });
    expect(sent).toHaveLength(1);
  });
  test("errors never repeat what the server said", async () => {
    replies = [fail(400)];
    await expect(make().chat(ask("x"))).rejects.not.toThrow(/private text/);
  });
});

describe("cost cap", () => {
  test("a paid model is refused before anything is sent", async () => {
    await expect(make({ models: ["big-model"] }).chat(ask("x"))).rejects.toThrow(LlmCostError);
    await expect(
      make({ baseUrl: "https://api.example.com/v1", models: ["a:free"] }).chat(ask("x")),
    ).rejects.toThrow(LlmCostError);
    expect(sent).toHaveLength(0);
  });
  test("a local model is free", async () => {
    await make({ baseUrl: "http://localhost:11434/v1", models: ["qwen"] }).chat(ask("x"));
    expect(sent).toHaveLength(1);
  });
  test("spending adds up across restarts and stops at the cap", async () => {
    replies = [ok("1", { usage: { cost: 0.06 } }), ok("2", { usage: { cost: 0.06 } })];
    await make({ models: ["paid"], maxUsd: 0.1 }).chat(ask("1"));
    await make({ models: ["paid"], maxUsd: 0.1 }).chat(ask("2"));
    await expect(make({ models: ["paid"], maxUsd: 0.1 }).chat(ask("3"))).rejects.toThrow(
      LlmCostError,
    );
  });
  test("a free model that reports a charge is stopped", async () => {
    replies = [ok("1", { usage: { cost: 0.01 } })];
    const client = make();
    await client.chat(ask("1"));
    await expect(client.chat(ask("2"))).rejects.toThrow(LlmCostError);
  });
  test("a paid answer without a price stops further paid calls", async () => {
    const client = make({ models: ["paid"], maxUsd: 5 });
    await client.chat(ask("1"));
    await expect(client.chat(ask("2"))).rejects.toThrow(LlmCostError);
  });
});

test("the usage log has numbers but no message text or key", async () => {
  replies = [fail(500), ok("private answer")];
  await make({ apiKey: "topvalue" }).chat(ask("private question"));
  const log = readFileSync(join(dir, "usage.jsonl"), "utf8");
  const rows = log
    .trim()
    .split("\n")
    .map((line) => JSON.parse(line));
  expect(rows).toHaveLength(2);
  expect(rows[0]).toMatchObject({ requested: "a:free", ok: false, status: 500 });
  expect(rows[1]).toMatchObject({
    ok: true,
    model: "served",
    promptTokens: 3,
    completionTokens: 2,
  });
  expect(log).not.toMatch(/private|topvalue/);
});

test("cache and log are readable by this user only, even in a shared folder", async () => {
  chmodSync(dir, 0o755);
  await make().chat(ask("x"));
  for (const file of ["llm.db", "usage.jsonl"]) {
    expect(statSync(join(dir, file)).mode & 0o077).toBe(0);
  }
});

describe("completeJson", () => {
  const Shape = z.object({ city: z.string() });
  test("reads plain and fenced JSON", async () => {
    replies = [ok('{"city":"Pune"}'), ok('```json\n{"city":"Pune"}\n```')];
    const client = make();
    expect((await completeJson(client, ask("1"), Shape)).value).toEqual({ city: "Pune" });
    expect((await completeJson(client, ask("2"), Shape)).value).toEqual({ city: "Pune" });
    expect(sent[0]?.body.response_format).toEqual({ type: "json_object" });
  });
  test("asks for one repair, showing what was wrong", async () => {
    replies = [ok('{"town":"Pune"}'), ok('{"city":"Pune"}')];
    const result = await completeJson(make(), ask("1"), Shape);
    expect(result).toMatchObject({ value: { city: "Pune" }, calls: 2 });
    expect(JSON.stringify(sent[1]?.body.messages)).toContain("city");
  });
  test("gives up after one repair without inventing anything", async () => {
    replies = [ok("sorry"), ok("still sorry")];
    await expect(completeJson(make(), ask("1"), Shape)).rejects.toThrow(LlmJsonError);
    expect(sent).toHaveLength(2);
  });
});

test("clearing the cache removes saved answers from the file, but keeps the budget", async () => {
  const client = make({ maxRequestsPerDay: 2 });
  const ask: ChatRequest = { messages: [{ role: "user", content: "hi" }] };
  replies.push(ok("lives in Quixotropolis"), ok("second"));
  await client.chat(ask);
  client.clearCache();
  const raw = ["llm.db", "llm.db-wal"]
    .map((name) => readFileSync(join(dir, name), "latin1"))
    .join("");
  expect(raw).not.toContain("Quixotropolis");
  expect((await client.chat(ask)).content).toBe("second");
  await expect(client.chat({ ...ask, repeat: 1 })).rejects.toThrow(LlmBudgetError);
});

describe("llmReranker", () => {
  test("returns scores in the order of the notes", async () => {
    replies.push(ok('{"scores":[{"note":2,"score":9},{"note":1,"score":1}]}'));
    expect(await llmReranker(make()).score("q", ["a", "b"])).toEqual([1, 9]);
  });
  test("asks again when a score is missing, doubled or out of range, then fails", async () => {
    const bad = [
      '{"scores":[{"note":1,"score":1}]}',
      '{"scores":[{"note":1,"score":1},{"note":1,"score":2}]}',
    ];
    replies.push(...bad.map((text) => ok(text)));
    await expect(llmReranker(make()).score("q", ["a", "b"])).rejects.toThrow(LlmJsonError);
    expect(sent).toHaveLength(2);
  });
  test("no notes, no call", async () => {
    expect(await llmReranker(make()).score("q", [])).toEqual([]);
    expect(sent).toHaveLength(0);
  });
});

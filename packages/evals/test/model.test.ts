import type { ChatRequest } from "@memlantern/core";
import { afterEach, expect, test } from "vitest";
import { z } from "zod";
import { fromWire, Model, openProxy } from "../src/model.ts";

const closers: (() => Promise<void>)[] = [];
afterEach(async () => {
  for (const close of closers.splice(0)) await close();
});
const answer = {
  content: '{"ok":true}',
  toolCalls: [{ id: "1", name: "add", arguments: "{}" }],
  finishReason: "tool_calls",
  model: "m",
  promptTokens: 90,
  completionTokens: 10,
  cached: true,
};
function make(window = 1000) {
  const sent: ChatRequest[] = [];
  const chat = async (request: ChatRequest) => {
    sent.push(request);
    return answer;
  };
  return { sent, model: new Model("m", { chat, close: () => undefined }, window) };
}

test("every request keeps to one model and carries the repeat, so that repeats are real", async () => {
  const { sent, model } = make();
  model.begin(3);
  await model.chat({ messages: [] });
  expect(sent[0]).toMatchObject({ repeat: 3, fallback: false, maxTokens: 4096 });
  await model.json([], z.object({ ok: z.boolean() }));
  expect(sent[1]).toMatchObject({ repeat: 3, json: true, thinking: false });
});

test("use is counted for each item, with prompts that filled the window", async () => {
  const { model } = make(100);
  model.begin(1);
  await model.chat({ messages: [] });
  await model.chat({ messages: [] });
  expect(model.usage).toEqual({
    requests: 2,
    cached: 2,
    promptTokens: 180,
    completionTokens: 20,
    overflows: 2,
  });
  model.begin(1);
  expect(model.usage.requests).toBe(0);
});

test("the proxy passes requests on and answers in the OpenAI format", async () => {
  const { sent, model } = make();
  const proxy = await openProxy(model);
  closers.push(proxy.close);
  const post = (body: string, path = "/chat/completions") =>
    fetch(`${proxy.url}${path}`, { method: "POST", body });
  const response = await post(
    JSON.stringify({
      model: "ignored",
      messages: [
        { role: "user", content: [{ type: "text", text: "hi" }] },
        {
          role: "assistant",
          content: null,
          tool_calls: [{ id: "1", type: "function", function: { name: "add", arguments: "{}" } }],
        },
        { role: "tool", tool_call_id: "1", content: "done" },
      ],
      response_format: { type: "json_object" },
    }),
  );
  expect(await response.json()).toMatchObject({
    choices: [{ message: { content: '{"ok":true}', tool_calls: [{ id: "1" }] } }],
    usage: { total_tokens: 100 },
  });
  expect(sent[0]).toMatchObject({
    json: true,
    thinking: false,
    messages: [
      { role: "user", content: "hi" },
      { role: "assistant", toolCalls: [{ id: "1", name: "add", arguments: "{}" }] },
      { role: "tool", toolCallId: "1", content: "done" },
    ],
  });
  expect((await post("{")).status).toBe(400);
  expect((await post("{}", "/models")).status).toBe(404);
});

test("thinking follows the request, and streaming is refused", () => {
  const messages = [{ role: "user", content: "x" }];
  expect(fromWire({ messages, reasoning_effort: "high" }).thinking).toBe(true);
  expect(fromWire({ messages, reasoning_effort: "none" }).thinking).toBe(false);
  expect(() => fromWire({ messages, stream: true })).toThrow(/Streaming/);
});

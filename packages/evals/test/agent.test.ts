import { type ChatAnswer, type ChatRequest, LlmError } from "@memlantern/core";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { expect, test } from "vitest";
import { z } from "zod";
import { runChat } from "../src/agent/loop.ts";
import { agentPrompt } from "../src/agent/prompt.ts";
import { none } from "../src/systems/none.ts";
import { entityHits, graphHits } from "../src/systems/official.ts";

const say = (content: string, ...calls: [string, string][]): ChatAnswer => ({
  content,
  toolCalls: calls.map(([name, args], i) => ({ id: `c${i}`, name, arguments: args })),
  finishReason: "stop",
  model: "m",
  promptTokens: 1,
  completionTokens: 1,
  cached: false,
});
function scripted(...answers: ChatAnswer[]) {
  const sent: ChatRequest[] = [];
  const chat = async (request: ChatRequest) => {
    sent.push(structuredClone(request));
    return answers[Math.min(sent.length, answers.length) - 1] as ChatAnswer;
  };
  return { sent, chat };
}
async function echoServer(): Promise<Client> {
  const server = new McpServer({ name: "t", version: "0" });
  server.registerTool("echo", { inputSchema: { text: z.string() } }, async ({ text }) => {
    if (text === "boom") throw new Error("broken");
    return { content: [{ type: "text", text: `got ${text}` }] };
  });
  const client = new Client({ name: "t", version: "0" });
  const [a, b] = InMemoryTransport.createLinkedPair();
  await Promise.all([server.connect(a), client.connect(b)]);
  return client;
}
const none1 = { dir: "", llmUrl: "", model: "", ollamaUrl: "" };

test("the agent uses tools, sees their answers, and keeps the chat over several messages", async () => {
  const model = scripted(say("", ["echo", '{"text":"a"}']), say("first"), say("second"));
  const chat = await runChat(model, await echoServer(), "SYS", ["one", "two"]);
  expect(chat).toMatchObject({ answer: "second", outOfSteps: false });
  expect(chat.calls).toEqual([
    { name: "echo", input: { text: "a" }, error: false, output: "got a" },
  ]);
  expect(model.sent[1]?.messages.at(-1)).toEqual({
    role: "tool",
    toolCallId: "c0",
    content: "got a",
  });
  expect(model.sent[2]?.messages.map((m) => m.role)).toEqual([
    "system",
    "user",
    "assistant",
    "tool",
    "assistant",
    "user",
  ]);
});

test("bad arguments, unknown tools and failing tools are errors the agent can read", async () => {
  const model = scripted(
    say("", ["echo", "{no"], ["nothing", "{}"], ["echo", '{"text":"boom"}']),
    say("sorry"),
  );
  const { calls, answer } = await runChat(model, await echoServer(), "", ["x"]);
  expect(calls.map((call) => call.error)).toEqual([true, true, true]);
  expect(answer).toBe("sorry");
});

test("an agent that never stops calling tools gives no answer", async () => {
  const model = scripted(say("thinking", ["echo", '{"text":"a"}']));
  const chat = await runChat(model, await echoServer(), "", ["x"], 3);
  expect(chat).toMatchObject({ answer: "", outOfSteps: true });
  expect(model.sent).toHaveLength(3);
  // An answer to an earlier message must not count for the last one.
  const later = scripted(say("fine"), say("", ["echo", '{"text":"a"}']));
  expect(await runChat(later, await echoServer(), "", ["x", "y"], 3)).toMatchObject({
    answer: "",
    outOfSteps: true,
  });
});

test("a model that says nothing ends its turn, but a lost LLM is not hidden", async () => {
  const failing = (status?: number) => {
    let n = 0;
    return {
      chat: async () => {
        if (n++ === 0) return say("", ["echo", '{"text":"a"}']);
        throw new LlmError("x", status);
      },
    };
  };
  const chat = await runChat(failing(200), await echoServer(), "", ["x"]);
  expect(chat).toMatchObject({ answer: "", silent: 1, outOfSteps: false });
  expect(chat.calls).toHaveLength(1);
  await expect(runChat(failing(), await echoServer(), "", ["x"])).rejects.toThrow(LlmError);
});

test("without memory there are no tools in the request", async () => {
  const model = scripted(say("hello"));
  await runChat(model, await none.open(none1), "", ["x"]);
  expect(model.sent[0]).not.toHaveProperty("tools");
});

test("the prompt is the same for every system, apart from what the system says", () => {
  const plain = agentPrompt("2026-01-01", undefined);
  expect(agentPrompt("2026-01-01", "USE ME").startsWith(plain)).toBe(true);
});

test("a graph becomes one result for each observation and relation", () => {
  const graph = {
    entities: [{ name: "Tara", entityType: "person", observations: ["lives in Pune", "sings"] }],
    relations: [{ from: "Tara", to: "Acme", relationType: "works_at" }],
  };
  expect(graphHits(graph).map((hit) => hit.text)).toEqual([
    "Tara: lives in Pune",
    "Tara: sings",
    "Tara works_at Acme",
  ]);
  expect(entityHits(graph).map((hit) => hit.text)).toEqual([
    "Tara: lives in Pune; sings",
    "Tara works_at Acme",
  ]);
});

test("a hidden tool is neither offered nor usable", async () => {
  const model = scripted(say("", ["echo", '{"text":"a"}']), say("done"));
  const { calls } = await runChat(model, await echoServer(), "", ["x"], 8, ["echo"]);
  expect(model.sent[0]).not.toHaveProperty("tools");
  expect(calls).toMatchObject([{ error: true, output: "There is no such tool." }]);
});

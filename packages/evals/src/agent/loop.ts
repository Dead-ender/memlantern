import { type ChatAnswer, type ChatMessage, LlmError } from "@memlantern/core";
import type { Client } from "@modelcontextprotocol/sdk/client/index.js";
import type { Model } from "../model.ts";
import { callTool } from "../systems/connect.ts";

export type Call = { name: string; input: unknown; error: boolean; output: string };
export type Chat = {
  answer: string;
  calls: Call[];
  /** The agent was still calling tools when its steps ran out, so there is no answer. */
  outOfSteps: boolean;
  /** How often the model gave no usable reply, even after trying again. */
  silent: number;
};

export async function toolList(client: Client, hidden: string[] = []): Promise<object[]> {
  if (!client.getServerCapabilities()?.tools) return [];
  const { tools } = await client.listTools();
  const shown = tools.filter((tool) => !hidden.includes(tool.name));
  return shown.map(({ name, description, inputSchema }) => ({
    type: "function",
    function: { name, description, parameters: inputSchema },
  }));
}

/** One chat: every text is a message from the person. Returns the last answer and all tool calls. */
export async function runChat(
  model: Pick<Model, "chat">,
  client: Client,
  system: string,
  texts: string[],
  maxSteps = 8,
  hidden: string[] = [],
): Promise<Chat> {
  const tools = await toolList(client, hidden);
  const messages: ChatMessage[] = [{ role: "system", content: system }];
  const calls: Call[] = [];
  let answer = "";
  let outOfSteps = false;
  let silent = 0;
  for (const text of texts) {
    messages.push({ role: "user", content: text });
    answer = "";
    outOfSteps = true;
    for (let step = 0; step < maxSteps; step++) {
      let reply: Pick<ChatAnswer, "content" | "toolCalls">;
      try {
        reply = await model.chat({
          messages,
          ...(tools.length > 0 ? { tools } : {}),
          temperature: 0,
          thinking: true,
        });
      } catch (error) {
        // The model said nothing, or nothing readable. What its tools did before that still counts.
        if (!(error instanceof LlmError) || error.status !== 200) throw error;
        silent++;
        reply = { content: "", toolCalls: [] };
      }
      const { content, toolCalls } = reply;
      messages.push({
        role: "assistant",
        content,
        ...(toolCalls.length > 0 ? { toolCalls } : {}),
      });
      if (toolCalls.length === 0) {
        answer = content;
        outOfSteps = false;
        break;
      }
      for (const call of toolCalls) {
        const done = hidden.includes(call.name)
          ? {
              name: call.name,
              input: call.arguments,
              error: true,
              output: "There is no such tool.",
            }
          : await use(client, call.name, call.arguments);
        calls.push(done);
        messages.push({ role: "tool", toolCallId: call.id, content: done.output });
      }
    }
  }
  return { answer, calls, outOfSteps, silent };
}

async function use(client: Client, name: string, json: string): Promise<Call> {
  let input: unknown = json;
  try {
    input = JSON.parse(json || "{}");
  } catch {
    return { name, input, error: true, output: "The arguments were not valid JSON." };
  }
  try {
    const { text, error } = await callTool(client, name, input as Record<string, unknown>);
    return { name, input, error, output: text };
  } catch (error) {
    return { name, input, error: true, output: `The tool failed: ${(error as Error).message}` };
  }
}

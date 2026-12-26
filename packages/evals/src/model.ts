import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { join } from "node:path";
import {
  type ChatAnswer,
  type ChatMessage,
  type ChatRequest,
  completeJson,
  LlmBudgetError,
  LlmClient,
  type LlmConfig,
  LlmCostError,
  LlmError,
  type ToolCall,
} from "@memlantern/core";
import { z } from "zod";

export type Usage = {
  requests: number;
  /** Answered from the cache: these took no time, so the row's time means nothing. */
  cached: number;
  promptTokens: number;
  completionTokens: number;
  /** Prompts that filled the window set for the model. Some servers cut them, others read all of it. */
  overflows: number;
};
const noUsage = (): Usage => ({
  requests: 0,
  cached: 0,
  promptTokens: 0,
  completionTokens: 0,
  overflows: 0,
});

/** The LLM itself is gone or used up. The run must stop, because no system is to blame. */
export class RunStopped extends Error {
  override name = "RunStopped";
}

const MAX_TOKENS = 4096;

/** True when trying other items makes no sense. A refused or useless answer concerns one item only. */
export function stopsRun(error: unknown): boolean {
  if (error instanceof LlmBudgetError || error instanceof LlmCostError) return true;
  return error instanceof LlmError && ![200, 400, 413, 422].includes(error.status ?? 0);
}

type Client = Pick<LlmClient, "chat" | "close">;

/** The one model of a run. Our own calls and those of the systems under test all pass through here. */
export class Model {
  readonly name: string;
  readonly #client: Client;
  readonly #window: number;
  #repeat = 1;
  #seed: number | undefined;
  #usage = noUsage();
  #stopped: RunStopped | undefined;

  constructor(name: string, client: Client, window: number) {
    this.name = name;
    this.#client = client;
    this.#window = window;
  }

  static open(config: LlmConfig, window: number): Model {
    const [name] = config.models;
    if (!name) throw new Error("Set LLM_MODELS");
    return new Model(name, new LlmClient({ ...config, models: [name] }), window);
  }

  /** Starts a new count. Different repeats never share an answer from the cache. */
  begin(repeat: number): void {
    this.#repeat = repeat;
    this.#seed = undefined;
    this.#usage = noUsage();
  }

  /** For the rest of this item: asks the model to use this seed. */
  seed(seed: number): void {
    this.#seed = seed;
  }

  get usage(): Usage {
    return { ...this.#usage };
  }

  /** Throws if the LLM failed at any time, also when a system under test swallowed the error. */
  check(): void {
    if (this.#stopped) throw this.#stopped;
  }

  async chat(request: ChatRequest): Promise<ChatAnswer> {
    this.check();
    const usage = this.#usage;
    try {
      const answer = await this.#client.chat({
        maxTokens: MAX_TOKENS,
        ...request,
        ...(this.#seed === undefined ? {} : { seed: this.#seed }),
        repeat: this.#repeat,
        fallback: false,
      });
      usage.requests++;
      if (answer.cached) usage.cached++;
      usage.promptTokens += answer.promptTokens ?? 0;
      usage.completionTokens += answer.completionTokens ?? 0;
      if ((answer.promptTokens ?? 0) + (answer.completionTokens ?? 0) >= this.#window)
        usage.overflows++;
      return answer;
    } catch (error) {
      if (stopsRun(error)) this.#stopped ??= new RunStopped((error as Error).message);
      throw this.#stopped ?? error;
    }
  }

  async json<T>(
    messages: ChatMessage[],
    schema: z.ZodType<T>,
    { thinking = false } = {},
  ): Promise<T> {
    const request = { messages, temperature: 0, thinking };
    return (await completeJson(this as unknown as LlmClient, request, schema)).value;
  }

  close(): void {
    this.#client.close();
  }
}

const Wire = z.object({
  messages: z.array(
    z.object({
      role: z.enum(["system", "developer", "user", "assistant", "tool"]),
      content: z
        .union([z.string(), z.array(z.object({ type: z.literal("text"), text: z.string() }))])
        .nullish(),
      tool_call_id: z.string().optional(),
      tool_calls: z
        .array(
          z.object({
            id: z.string(),
            function: z.object({ name: z.string(), arguments: z.string() }),
          }),
        )
        .optional(),
    }),
  ),
  tools: z.array(z.looseObject({})).optional(),
  temperature: z.number().optional(),
  max_tokens: z.number().optional(),
  response_format: z.looseObject({ type: z.string() }).optional(),
  reasoning_effort: z.string().optional(),
  stream: z.boolean().optional(),
});

/** A request in the OpenAI format as one of ours. */
export function fromWire(body: unknown): ChatRequest {
  const wire = Wire.parse(body);
  if (wire.stream) throw new Error("Streaming is not supported");
  const messages = wire.messages.map((m): ChatMessage => {
    const content =
      typeof m.content === "string"
        ? m.content
        : (m.content ?? []).map((part) => part.text).join("\n");
    if (m.role === "tool") return { role: "tool", toolCallId: m.tool_call_id ?? "", content };
    if (m.role === "assistant") {
      const toolCalls: ToolCall[] = (m.tool_calls ?? []).map((call) => ({
        id: call.id,
        ...call.function,
      }));
      return { role: "assistant", content, ...(toolCalls.length > 0 ? { toolCalls } : {}) };
    }
    return { role: m.role === "developer" ? "system" : m.role, content };
  });
  const json = (wire.response_format?.type ?? "text") !== "text";
  return {
    messages,
    json,
    // Systems that say nothing get what memlantern's own extraction uses.
    thinking: wire.reasoning_effort !== undefined && wire.reasoning_effort !== "none",
    temperature: wire.temperature ?? 0,
    ...(wire.tools?.length ? { tools: wire.tools } : {}),
    ...(wire.max_tokens ? { maxTokens: wire.max_tokens } : {}),
  };
}

function toWire(answer: ChatAnswer): object {
  return {
    id: "eval",
    object: "chat.completion",
    created: 0,
    model: answer.model,
    choices: [
      {
        index: 0,
        finish_reason: answer.finishReason ?? "stop",
        message: {
          role: "assistant",
          content: answer.content,
          ...(answer.toolCalls.length > 0
            ? {
                tool_calls: answer.toolCalls.map(({ id, name, arguments: args }) => ({
                  id,
                  type: "function",
                  function: { name, arguments: args },
                })),
              }
            : {}),
        },
      },
    ],
    usage: {
      prompt_tokens: answer.promptTokens ?? 0,
      completion_tokens: answer.completionTokens ?? 0,
      total_tokens: (answer.promptTokens ?? 0) + (answer.completionTokens ?? 0),
    },
  };
}

/** An OpenAI-compatible address, on this computer only, that passes everything to the model. */
export async function openProxy(model: Model): Promise<{ url: string; close(): Promise<void> }> {
  const handle = async (req: IncomingMessage, res: ServerResponse) => {
    const send = (status: number, value: object) => {
      res.writeHead(status, { "content-type": "application/json" });
      res.end(JSON.stringify(value));
    };
    if (req.method !== "POST" || req.url !== "/v1/chat/completions")
      return send(404, { error: { message: "Not found" } });
    let request: ChatRequest;
    try {
      const chunks: Buffer[] = [];
      for await (const chunk of req) chunks.push(chunk as Buffer);
      request = fromWire(JSON.parse(Buffer.concat(chunks).toString("utf8")));
    } catch (error) {
      return send(400, { error: { message: `Bad request: ${(error as Error).message}` } });
    }
    try {
      send(200, toWire(await model.chat(request)));
    } catch (error) {
      // 400, so that the caller does not try again: our client already did.
      send(400, { error: { message: (error as Error).message } });
    }
  };
  const server = createServer((req, res) => void handle(req, res).catch(() => res.destroy()));
  // A local model can think for minutes before the first byte.
  server.requestTimeout = 0;
  server.headersTimeout = 0;
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  return {
    url: `http://127.0.0.1:${(server.address() as AddressInfo).port}/v1`,
    close: () =>
      new Promise((resolve) => {
        server.closeAllConnections();
        server.close(() => resolve());
      }),
  };
}

export const llmStateDir = (cache: string) => join(cache, "llm");

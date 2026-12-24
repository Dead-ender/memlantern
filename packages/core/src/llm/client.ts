import { createHash } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
import { z } from "zod";
import { isLocalUrl, isOpenRouterUrl, type LlmConfig } from "../config.ts";
import { LlmBudgetError, LlmCostError, LlmError } from "../errors.ts";
import { withSpan } from "../telemetry.ts";
import { RateLimiter } from "./limiter.ts";
import { LlmState } from "./state.ts";

export type ToolCall = { id: string; name: string; arguments: string };
export type ChatMessage =
  | { role: "system" | "user"; content: string }
  | { role: "assistant"; content: string | null; toolCalls?: ToolCall[] }
  | { role: "tool"; toolCallId: string; content: string };

export type ChatRequest = {
  messages: ChatMessage[];
  /** Tool definitions in the OpenAI function format. */
  tools?: object[];
  temperature?: number;
  maxTokens?: number;
  /** Ask for a JSON object. */
  json?: boolean;
  /** Needed for reliable tool use with the local model; leave out for the model's own default. */
  thinking?: boolean;
  /** For repeatable answers, if the model supports it. */
  seed?: number;
  /** Evals set this so that repeats 1, 2 and 3 are separate real calls. Never sent. */
  repeat?: number;
  /** Set to false in evals, where one run must use one model. */
  fallback?: boolean;
};

export type ChatAnswer = {
  content: string;
  toolCalls: ToolCall[];
  finishReason: string | null;
  /** The model that answered, as reported by the server. */
  model: string;
  promptTokens: number | null;
  completionTokens: number | null;
  cached: boolean;
};

type Deps = {
  now: () => number;
  sleep: (ms: number) => Promise<void>;
  fetch: (url: string, init: RequestInit) => Promise<Response>;
};

const ATTEMPTS_PER_MODEL = 3;
const MAX_WAIT_MS = 60_000;

const Reply = z.object({
  model: z.string().nullish(),
  choices: z
    .array(
      z.object({
        finish_reason: z.string().nullish(),
        message: z.object({
          content: z.string().nullish(),
          tool_calls: z
            .array(
              z.object({
                id: z.string(),
                function: z.object({ name: z.string(), arguments: z.string() }),
              }),
            )
            .nullish(),
        }),
      }),
    )
    .min(1),
  usage: z
    .object({
      prompt_tokens: z.number().nullish(),
      completion_tokens: z.number().nullish(),
      cost: z.number().nullish(),
    })
    .nullish(),
});

/** The only place in the project that calls an LLM. */
export class LlmClient {
  readonly #config: LlmConfig;
  readonly #deps: Deps;
  readonly #state: LlmState;
  readonly #limiter: RateLimiter;
  /** Requests on their way, so that identical ones made together are sent once. */
  readonly #pending = new Map<string, Promise<ChatAnswer>>();

  constructor(config: LlmConfig, deps: Partial<Deps> = {}) {
    this.#config = config;
    this.#deps = {
      now: Date.now,
      sleep: async (ms) => {
        await delay(ms);
      },
      fetch: (url, init) => fetch(url, init),
      ...deps,
    };
    this.#state = new LlmState(config.stateDir);
    this.#limiter = new RateLimiter(config.rpm, this.#deps.now, this.#deps.sleep);
  }

  /** Forgets saved answers, which can contain what the user wrote. */
  clearCache(): void {
    this.#state.clearCache();
  }

  close(): void {
    this.#state.close();
  }

  chat(request: ChatRequest): Promise<ChatAnswer> {
    return withSpan("llm.chat", {}, async (set) => {
      const { models } = this.#config;
      const chain = request.fallback === false ? models.slice(0, 1) : models;
      let last: LlmError | undefined;
      for (const model of chain) {
        try {
          const answer = await this.#ask(model, request);
          set({
            cached: answer.cached,
            prompt_tokens: answer.promptTokens ?? 0,
            completion_tokens: answer.completionTokens ?? 0,
          });
          return answer;
        } catch (error) {
          if (!(error instanceof LlmError) || !canFallBack(error)) throw error;
          last = error;
        }
      }
      throw last ?? new LlmError("No LLM model is configured");
    });
  }

  async #ask(model: string, request: ChatRequest): Promise<ChatAnswer> {
    const body = JSON.stringify(wireBody(model, request));
    const key = createHash("sha256")
      .update(JSON.stringify([this.#config.baseUrl, body, request.repeat ?? 0]))
      .digest("hex");
    const hit = this.#state.cached(key) as ChatAnswer | undefined;
    if (hit) return { ...hit, cached: true };

    const pending = this.#pending.get(key);
    if (pending) return pending;
    const answer = this.#request(model, body, key).finally(() => this.#pending.delete(key));
    this.#pending.set(key, answer);
    return answer;
  }

  async #request(model: string, body: string, key: string): Promise<ChatAnswer> {
    for (let attempt = 1; ; attempt++) {
      await this.#limiter.take();
      this.#checkCost(model);
      if (!this.#state.spendRequest(this.#deps.now(), this.#config.maxRequestsPerDay)) {
        throw new LlmBudgetError(
          `Daily limit of ${this.#config.maxRequestsPerDay} LLM requests reached. It resets at midnight UTC.`,
        );
      }
      const result = await this.#send(model, body);
      if (result.answer) {
        if (result.answer.finishReason !== "length") this.#state.store(key, result.answer);
        return result.answer;
      }
      if (!result.retry || attempt === ATTEMPTS_PER_MODEL) throw result.error;
      await this.#deps.sleep(Math.min(result.waitMs ?? 1000 * 2 ** (attempt - 1), MAX_WAIT_MS));
    }
  }

  async #send(
    model: string,
    body: string,
  ): Promise<
    { answer: ChatAnswer } | { answer?: never; error: LlmError; retry: boolean; waitMs?: number }
  > {
    const { baseUrl, apiKey, timeoutMs } = this.#config;
    const started = this.#deps.now();
    const log = (
      ok: boolean,
      status: number | null,
      answer?: ChatAnswer,
      usd: number | null = null,
    ) =>
      this.#state.log({
        at: new Date(started).toISOString(),
        requested: model,
        model: answer?.model ?? null,
        ok,
        status,
        ms: this.#deps.now() - started,
        promptTokens: answer?.promptTokens ?? null,
        completionTokens: answer?.completionTokens ?? null,
        usd,
      });

    let response: Response;
    let data: unknown;
    try {
      response = await this.#deps.fetch(`${baseUrl}/chat/completions`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          ...(apiKey ? { authorization: `Bearer ${apiKey}` } : {}),
        },
        body,
        // Following a redirect could hand the key or the text to another host.
        redirect: "error",
        signal: AbortSignal.timeout(timeoutMs),
      });
      data = await response.json().catch(() => undefined);
    } catch {
      log(false, null);
      return {
        error: new LlmError("Could not reach the LLM server, or it timed out"),
        retry: true,
      };
    }

    const { status } = response;
    if (!response.ok) {
      log(false, status);
      const waitMs = retryAfter(response.headers.get("retry-after"), this.#deps.now());
      return {
        // The server's own message is left out: it can repeat what the user wrote.
        error: new LlmError(`The LLM server answered with HTTP ${status}`, status),
        retry: status === 408 || status === 429 || status >= 500,
        ...(waitMs === undefined ? {} : { waitMs }),
      };
    }
    const reply = Reply.safeParse(data);
    const choice = reply.data?.choices[0];
    // An empty answer is a failure, unless the model called a tool or ran out of room.
    const empty =
      !choice?.message.content?.trim() &&
      !choice?.message.tool_calls?.length &&
      choice?.finish_reason !== "length";
    if (!reply.data || !choice || empty) {
      log(false, status);
      return { error: new LlmError("The LLM server sent an unusable answer", status), retry: true };
    }

    const usage = reply.data.usage;
    const answer: ChatAnswer = {
      content: choice.message.content ?? "",
      toolCalls: (choice.message.tool_calls ?? []).map((call) => ({
        id: call.id,
        name: call.function.name,
        arguments: call.function.arguments,
      })),
      finishReason: choice.finish_reason ?? null,
      model: reply.data.model ?? model,
      promptTokens: usage?.prompt_tokens ?? null,
      completionTokens: usage?.completion_tokens ?? null,
      cached: false,
    };
    const usd = usage?.cost ?? (this.#isFree(model) ? 0 : null);
    this.#state.addSpend(usd);
    log(true, status, answer, usd);
    return { answer };
  }

  #isFree(model: string): boolean {
    const { baseUrl } = this.#config;
    return isLocalUrl(baseUrl) || (isOpenRouterUrl(baseUrl) && model.endsWith(":free"));
  }

  #checkCost(model: string): void {
    if (isLocalUrl(this.#config.baseUrl)) return;
    const { usd, unknown } = this.#state.spent();
    const { maxUsd } = this.#config;
    if (usd > maxUsd) {
      throw new LlmCostError(
        `LLM spending is $${usd.toFixed(4)}, over the $${maxUsd} cap (LLM_MAX_USD)`,
      );
    }
    if (this.#isFree(model)) return;
    if (usd >= maxUsd) {
      throw new LlmCostError(
        `"${model}" is not known to be free, and the LLM_MAX_USD cap is $${maxUsd}`,
      );
    }
    if (unknown) {
      throw new LlmCostError(
        "An earlier paid LLM call did not report its price, so the cap cannot be kept",
      );
    }
  }
}

/** Another model may still work after these. A bad key or bad request would fail everywhere. */
function canFallBack({ status }: LlmError): boolean {
  return status === undefined || ![400, 401, 402, 403].includes(status);
}

function retryAfter(header: string | null, now: number): number | undefined {
  if (!header) return undefined;
  const seconds = Number(header);
  const ms = Number.isFinite(seconds) ? seconds * 1000 : Date.parse(header) - now;
  return Number.isFinite(ms) ? Math.max(0, ms) : undefined;
}

function wireBody(model: string, request: ChatRequest): object {
  return {
    model,
    messages: request.messages.map((message) => {
      if (message.role === "tool") {
        return { role: "tool", tool_call_id: message.toolCallId, content: message.content };
      }
      if (message.role === "assistant" && message.toolCalls?.length) {
        return {
          role: "assistant",
          content: message.content,
          tool_calls: message.toolCalls.map((call) => ({
            id: call.id,
            type: "function",
            function: { name: call.name, arguments: call.arguments },
          })),
        };
      }
      return { role: message.role, content: message.content };
    }),
    // Undefined values are dropped by JSON.stringify.
    tools: request.tools,
    temperature: request.temperature,
    max_tokens: request.maxTokens,
    seed: request.seed,
    reasoning_effort:
      request.thinking === undefined ? undefined : request.thinking ? "high" : "none",
    response_format: request.json ? { type: "json_object" } : undefined,
  };
}

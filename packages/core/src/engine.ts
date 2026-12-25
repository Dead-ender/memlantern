import { z } from "zod";
import type { Config } from "./config.ts";
import { ollamaEmbedder, openAiEmbedder } from "./embed/http.ts";
import { localEmbedder } from "./embed/local.ts";
import type { Embedder } from "./embed/types.ts";
import { ConfigError, InvalidInputError } from "./errors.ts";
import { Ingester, type IngestResult, type Progress } from "./extract/ingest.ts";
import { LlmClient } from "./llm/client.ts";
import { crossEncoder } from "./rerank/cross-encoder.ts";
import { llmReranker } from "./rerank/llm.ts";
import type { Reranker } from "./rerank/types.ts";
import { factText, type Recalled, type Retriever, retrieve } from "./retrieve/pipeline.ts";
import { quote } from "./retrieve/quote.ts";
import { assertSafeFact, assertScope } from "./safety/guard.ts";
import { createStore } from "./store/create.ts";
import { containsWords, sameKey } from "./store/text.ts";
import type { NewLink, Quote, Store } from "./store/types.ts";
import { withSpan } from "./telemetry.ts";
import type { Fact, Message, Scope } from "./types.ts";

export type EngineOptions = {
  store: Store;
  embedder: Embedder;
  owner: string;
  namespace: string;
  reranker?: Reranker | undefined;
  /** Only needed for `ingest`. */
  llm?: LlmClient | undefined;
  retrievers?: Retriever[];
  /** Cosine similarity from which a stored fact is shown as similar. */
  similarMin?: number;
  /** Cosine similarity from which `ingest` asks the model to compare two facts. */
  compareMin?: number;
  /** Problems that did not stop the call. Never contains user text. */
  onWarning?: (message: string) => void;
  /** Clears other places that may hold purged text, such as the LLM cache. */
  onPurge?: () => void;
  onClose?: () => void;
};

/** From a small measurement: corrections scored 0.66 to 0.91, unrelated facts 0.35 to 0.70. */
const SIMILAR_MIN = 0.65;
/** Lower, because a missed correction is worse than an extra question: "moved to Nagpur" scored 0.59. */
const COMPARE_MIN = 0.5;
const SIMILAR_MAX_COUNT = 3;

const text = (max: number) =>
  z
    .string()
    .transform((value) => value.normalize("NFC").replaceAll("\u0000", "").trim())
    .pipe(z.string().min(1).max(max));
const session = z.string().optional();
const RememberInput = z.object({
  subject: text(200),
  fact: text(4000),
  kind: z
    .enum(["attribute", "event", "relationship", "preference", "instruction"])
    .default("attribute"),
  replaces: z.string().min(1).optional(),
  session,
});
const RecallInput = z.object({
  query: text(2000),
  limit: z.number().int().min(1).max(20).default(5),
  session,
  includeReplaced: z.boolean().default(false),
});
const ForgetInput = z.object({
  id: z.string().min(1),
  why: z.enum(["asked", "wrong"]).default("asked"),
  /** The part of the fact that stays, as a complete fact without the subject. */
  keep: text(4000).optional(),
});

const IngestInput = z.object({
  messages: z
    .array(
      z.object({
        role: text(50),
        text: z
          .string()
          .max(10_000)
          .transform((value) => value.normalize("NFC").replaceAll("\u0000", "").trim()),
        /** With a time zone, or a date only. */
        at: z.union([z.iso.datetime({ offset: true }), z.iso.date()]).optional(),
      }),
    )
    .min(1)
    .max(200),
  session,
  batchKey: z.string().min(1).max(200).optional(),
});
const HistoryInput = z.object({
  query: text(2000),
  limit: z.number().int().min(1).max(20).default(10),
  session,
});

function check<T extends z.ZodType>(schema: T, input: unknown): z.output<T> {
  const result = schema.safeParse(input);
  if (result.success) return result.data;
  const problems = result.error.issues.map((issue) => `${issue.path.join(".")}: ${issue.message}`);
  throw new InvalidInputError(`Invalid input. ${problems.join("; ")}`);
}

/** Remembers, finds, corrects and forgets facts for one owner and namespace. */
export class Engine {
  readonly #options: EngineOptions;
  /** `recall` and `quotes` are asked the same question one after the other. */
  #asked: { text: string; vectors: Promise<Float32Array[]> } | undefined;
  readonly #store: Store;
  readonly #ingester: Ingester | undefined;
  readonly #others = new Map<string, Engine>();

  constructor(options: EngineOptions) {
    assertScope(options);
    this.#options = options;
    this.#store = options.store;
    this.#ingester =
      options.llm &&
      new Ingester({
        store: options.store,
        embedder: options.embedder,
        llm: options.llm,
        compareMin: options.compareMin ?? COMPARE_MIN,
        onWarning: options.onWarning ?? (() => undefined),
      });
  }

  /** The same memory for another owner. It shares everything with this engine, so close only this one. */
  withOwner(owner: string): Engine {
    const known = this.#others.get(owner);
    if (known) return known;
    const engine = new Engine({ ...this.#options, owner });
    this.#others.set(owner, engine);
    return engine;
  }

  /** Loads the search models now, so that the first call does not have to wait for them. */
  async warmUp(): Promise<void> {
    await Promise.all([
      this.#options.embedder.embed(["warm up"], "query"),
      // Search works without it, so a problem here is only worth a warning once somebody searches.
      this.#options.reranker?.score("warm up", ["warm up"]).catch(() => undefined),
    ]);
  }

  /** The embedder, which reads the same question only once. */
  #embedder(): Embedder {
    const { embedder } = this.#options;
    return {
      id: embedder.id,
      dim: embedder.dim,
      embed: (texts, kind) => {
        const [text] = texts;
        if (kind !== "query" || texts.length !== 1 || text === undefined)
          return embedder.embed(texts, kind);
        if (this.#asked?.text !== text) {
          const asked = { text, vectors: embedder.embed(texts, kind) };
          this.#asked = asked;
          asked.vectors.catch(() => {
            if (this.#asked === asked) this.#asked = undefined;
          });
        }
        return this.#asked.vectors;
      },
    };
  }

  #scope(session?: string): Scope {
    const { owner, namespace } = this.#options;
    const scope = session === undefined ? { owner, namespace } : { owner, namespace, session };
    assertScope(scope);
    return scope;
  }

  /**
   * Stores a fact. `similar` lists close facts that are still current: if the new fact corrects one of
   * them, it should have been passed as `replaces`.
   */
  remember(
    input: z.input<typeof RememberInput>,
  ): Promise<{ fact: Fact; duplicate: boolean; similar: Fact[] }> {
    return withSpan("remember", {}, async () => {
      const { subject, fact: body, kind, replaces, session } = check(RememberInput, input);
      const scope = this.#scope(session);
      assertSafeFact(subject, body);

      if (replaces === undefined) {
        const same = await this.#store.findSame(scope, subject, body);
        if (same) return { fact: same, duplicate: true, similar: [] };
      }
      const old = replaces === undefined ? null : await this.#store.findFact(scope, replaces);
      if (old?.state === "current" && sameKey(old.subject, old.body) === sameKey(subject, body)) {
        throw new InvalidInputError(
          "This is word for word the fact that it should replace. Write the new fact, the one that is true now.",
        );
      }
      const [vector] = await this.#options.embedder.embed(
        [factText({ subject, body })],
        "document",
      );
      const embedding = vector ?? new Float32Array();
      const values = { subject, body, kind, origin: "stated" } as const;
      const { fact, duplicate } =
        replaces === undefined
          ? await this.#store.addFactOnce(scope, values, embedding)
          : {
              fact: await this.#store.replaceFact(scope, replaces, values, embedding),
              duplicate: false,
            };
      const similar = duplicate ? [] : await this.#similar(scope, fact.id, embedding);
      return { fact, duplicate, similar };
    });
  }

  async #similar(scope: Scope, id: string, vector: Float32Array): Promise<Fact[]> {
    const min = this.#options.similarMin ?? SIMILAR_MIN;
    const near = await this.#store.nearest(scope, vector, SIMILAR_MAX_COUNT + 1);
    const close = near
      .filter((item) => item.id !== id && item.score >= min)
      .slice(0, SIMILAR_MAX_COUNT);
    return this.#store.facts(
      scope,
      close.map((item) => item.id),
    );
  }

  recall(input: z.input<typeof RecallInput>): Promise<Recalled[]> {
    return withSpan("recall", {}, async (set) => {
      const { query, limit, session, includeReplaced } = check(RecallInput, input);
      const facts = await retrieve(this.#store, this.#embedder(), this.#scope(session), query, {
        limit,
        includeReplaced,
        retrievers: this.#options.retrievers ?? ["vector", "keyword", "links"],
        reranker: this.#options.reranker,
        onWarning: this.#options.onWarning ?? (() => undefined),
      });
      set({ limit, count: facts.length, reranked: this.#options.reranker !== undefined });
      return facts;
    });
  }

  /**
   * What was said in conversations about this, best first, for whoever answers with the facts from `recall`.
   * Learning keeps the facts that seemed to matter, and a question may be about the rest. `shown` holds the
   * messages that are shown already.
   */
  quotes(
    input: z.input<typeof RecallInput>,
    shown: Pick<Message, "role" | "text" | "at">[] = [],
  ): Promise<Quote[]> {
    return withSpan("quotes", {}, async (set) => {
      const { query, limit, session, includeReplaced } = check(RecallInput, input);
      const quotes = await quote(this.#store, this.#embedder(), this.#scope(session), query, {
        limit,
        includeReplaced,
        reranker: this.#options.reranker,
        onWarning: this.#options.onWarning ?? (() => undefined),
        shown,
      });
      set({ count: quotes.length });
      return quotes;
    });
  }

  /** Learns lasting facts from a conversation. Needs an LLM. */
  ingest(input: z.input<typeof IngestInput>, onProgress?: Progress): Promise<IngestResult> {
    return withSpan("ingest", {}, async (set) => {
      const { messages, session, batchKey } = check(IngestInput, input);
      if (!this.#ingester) {
        throw new ConfigError(
          "Ingest needs an LLM. Set LLM_MODELS, and LLM_BASE_URL for a local model. See .env.example.",
        );
      }
      const list = messages.map(({ at, ...rest }) => (at === undefined ? rest : { ...rest, at }));
      const result = await this.#ingester.ingest(this.#scope(session), list, batchKey, onProgress);
      set({ count: messages.length, llm_calls: result.llmCalls });
      return result;
    });
  }

  /** Finds messages of ingested conversations by their words. */
  async searchHistory(input: z.input<typeof HistoryInput>): Promise<Message[]> {
    const { query, limit, session } = check(HistoryInput, input);
    return this.#store.searchMessages(this.#scope(session), query, limit);
  }

  /** With `keep`, only a part is forgotten: the rest is stored as a new fact with the same subject. */
  forget(input: z.input<typeof ForgetInput>): Promise<{ forgotten: boolean; kept?: Fact }> {
    return withSpan("forget", {}, async () => {
      const { id, why, keep } = check(ForgetInput, input);
      const scope = this.#scope();
      if (keep === undefined) return { forgotten: await this.#store.forgetFact(scope, id, why) };

      const old = await this.#store.findFact(scope, id);
      if (!old || old.state === "forgotten") return { forgotten: false };
      if (old.state !== "current") {
        throw new InvalidInputError(
          "That fact is outdated, so no part of it can be kept as true. Leave keep out.",
        );
      }
      if (containsWords(keep, old.body)) {
        throw new InvalidInputError(
          "keep still says everything. Write only the part that the user wants to keep.",
        );
      }
      assertSafeFact(old.subject, keep);
      const [vector] = await this.#options.embedder.embed(
        [factText({ subject: old.subject, body: keep })],
        "document",
      );
      const kept = await this.#store.forgetPart(scope, id, why, keep, vector ?? new Float32Array());
      return kept ? { forgotten: true, kept } : { forgotten: false };
    });
  }

  /** With `audit`: forgotten facts and every session too. For the user, never for an agent. */
  async export(opts: { audit?: boolean } = {}): Promise<{ facts: Fact[]; links: NewLink[] }> {
    const scope = this.#scope();
    return {
      facts: await this.#store.exportAll(scope, opts),
      links: await this.#store.links(scope, opts),
    };
  }

  /** Really deletes everything that was forgotten. For the user, never for an agent. */
  async purge(): Promise<{ purged: number }> {
    try {
      return { purged: await this.#store.purge(this.#scope()) };
    } finally {
      this.#options.onPurge?.();
    }
  }

  async close(): Promise<void> {
    this.#options.onClose?.();
    await this.#store.close();
  }
}

export function createEmbedder(config: Config): Promise<Embedder> {
  const { embed, embedModel: model, embedUrl: url, embedApiKey: apiKey, modelsDir } = config;
  if (embed === "ollama") return ollamaEmbedder({ model, url, apiKey });
  if (embed === "openai") return openAiEmbedder({ model, url, apiKey });
  return localEmbedder(model, modelsDir);
}

/** Shows the embedding model as a step of its own in traces. */
function timed(embedder: Embedder): Embedder {
  return {
    id: embedder.id,
    dim: embedder.dim,
    embed: (texts, kind) =>
      withSpan("embed", { count: texts.length }, () => embedder.embed(texts, kind)),
  };
}

/** Builds an engine from settings. Closing it also closes the store and the LLM client. */
export async function openEngine(
  config: Config,
  onWarning: (message: string) => void = () => undefined,
): Promise<Engine> {
  if (config.rerank === "llm" && !config.llm) {
    throw new ConfigError("RECALLKIT_RERANK=llm also needs LLM_MODELS");
  }
  const embedder = timed(await createEmbedder(config));
  const store = createStore(config);
  await store.open({ embedModel: embedder.id, embedDim: embedder.dim });
  let llm: LlmClient | undefined;
  try {
    llm = config.llm ? new LlmClient(config.llm) : undefined;
  } catch (error) {
    await store.close();
    throw error;
  }
  const reranker =
    config.rerank === "cross-encoder"
      ? crossEncoder(config.modelsDir)
      : config.rerank === "llm" && llm
        ? llmReranker(llm)
        : undefined;
  return new Engine({
    store,
    embedder,
    reranker,
    llm,
    owner: config.owner,
    namespace: config.namespace,
    retrievers: config.retrievers,
    onWarning,
    onPurge: () => llm?.clearCache(),
    onClose: () => llm?.close(),
  });
}

import { createHash } from "node:crypto";
import { z } from "zod";
import type { Embedder } from "../embed/types.ts";
import {
  CredentialRefusedError,
  FactNotFoundError,
  FactReplacedError,
  InvalidInputError,
  LlmJsonError,
} from "../errors.ts";
import type { ChatMessage, ChatRequest, LlmClient } from "../llm/client.ts";
import { completeJson } from "../llm/json.ts";
import { factText } from "../retrieve/pipeline.ts";
import { messageText } from "../retrieve/shorten.ts";
import { assertNoCredentials, assertSafeFact, credentialMessages } from "../safety/guard.ts";
import { containsWords } from "../store/text.ts";
import type { NewMessage, Store } from "../store/types.ts";
import type { Fact, Message, Scope } from "../types.ts";
import { PROMPT_VERSIONS, PROMPTS, type Prompt } from "./prompts.ts";

export type IngestResult = {
  added: number;
  replaced: number;
  links: number;
  llmCalls: number;
  /** Messages left out: possible credentials, system and tool messages, empty ones, forgotten ones. */
  skippedMessages: number;
  /** Parts of the conversation for which the model gave no usable answer. */
  failedBatches: number;
  /** This conversation was already processed. The counts are from the first time. */
  repeated: boolean;
};

/** Called after each part of the conversation, with the number of messages. */
export type Progress = (done: number, total: number) => void;

type Options = {
  store: Store;
  embedder: Embedder;
  llm: LlmClient;
  /** Cosine similarity from which the model is asked to compare two facts. */
  compareMin: number;
  onWarning: (message: string) => void;
};

/** A message with what is known about its time. */
type Said = Message & {
  /** The speaker's own date, if a time was given. */
  dated: string | undefined;
  /** It was certainly said after this moment. Empty if no time was given. */
  notBefore: string;
};

/** A new fact on its way into the store. */
type Candidate = {
  subject: string;
  body: string;
  kind: Fact["kind"];
  source: Said;
  vector: Float32Array;
};

const BATCH_MESSAGES = 12;
/** Keeps a part and its answer well inside a 16k context, also in scripts that need more tokens. */
const BATCH_CHARS = 10_000;
/** Messages from the previous part that are shown for context. */
const CONTEXT_MESSAGES = 8;
const CONTEXT_CHARS = 500;
/** With more different dates in one part, the days around them are left out to keep the prompt short. */
const MAX_CALENDARS = 3;
const NEIGHBOURS = 3;
/** Higher than for current facts: the text of forgotten facts goes to the model only if it is really close. */
const FORGOTTEN_MIN = 0.65;
const MAX_FACTS = 50;
/** Characters. Below this, "no facts" is believed the first time. */
const WORTH_ASKING_AGAIN = 40;
const LOOK_AGAIN =
  "You listed no facts at all. Go through the messages once more, one by one, and list every fact a speaker tells about themselves or people they know. If there really is none, send the same answer again.";
/** Messages. Smaller parts are not split again. */
const WORTH_SPLITTING = 4;
/** Characters. So much text without a single fact is probably a mistake of the model. */
const MUST_HOLD_FACTS = 600;
const MAX_LINK_NOTES = 30;
const IGNORED_ROLES = new Set(["system", "developer", "tool", "function"]);

const clean = (max: number) =>
  z
    .string()
    .transform((value) => value.normalize("NFC").replaceAll("\u0000", "").trim())
    .pipe(z.string().min(1).max(max));
/** One entry per message, so that the model cannot skip a message without noticing. */
const factsSchema = (people: number[], count: number) =>
  z.object({
    messages: z
      .array(
        z.object({
          number: z.number().int().min(1).max(count),
          facts: z
            .array(
              z.object({
                subject: clean(200),
                fact: clean(1000),
                kind: z.enum(["attribute", "event", "relationship", "preference", "instruction"]),
              }),
            )
            .max(MAX_FACTS),
        }),
      )
      .superRefine((entries, context) => {
        const seen = new Set(entries.map((entry) => entry.number));
        const missing = people.filter((number) => !seen.has(number));
        if (missing.length > 0) {
          context.addIssue({
            code: "custom",
            message: `Entries are missing for: ${missing.join(", ")}`,
          });
        }
      }),
  });
const conflictSchema = (count: number) =>
  z.discriminatedUnion("verdict", [
    z.object({ verdict: z.literal("independent") }),
    z.object({ verdict: z.enum(["same", "replaces"]), note: z.number().int().min(1).max(count) }),
  ]);
type Verdict = z.infer<ReturnType<typeof conflictSchema>>;
const linksSchema = (count: number) => {
  const note = z.number().int().min(1).max(count);
  return z.object({ links: z.array(z.object({ from: note, to: note, label: clean(80) })) });
};

/** Learns lasting facts from conversations. */
export class Ingester {
  readonly #options: Options;
  /** Conversations are processed one after another, so that they cannot miss each other's facts. */
  #queue: Promise<unknown> = Promise.resolve();

  constructor(options: Options) {
    this.#options = options;
  }

  ingest(
    scope: Scope,
    messages: NewMessage[],
    batchKey?: string,
    onProgress?: Progress,
  ): Promise<IngestResult> {
    const result = this.#queue.then(() =>
      new Run(this.#options, scope).ingest(messages, batchKey, onProgress),
    );
    this.#queue = result.catch(() => undefined);
    return result;
  }
}

class Run {
  readonly #store: Store;
  readonly #options: Options;
  readonly #scope: Scope;
  /** Facts stored by this run, with the message each came from. */
  readonly #cameFrom = new Map<string, string>();
  readonly #result: IngestResult = {
    added: 0,
    replaced: 0,
    links: 0,
    llmCalls: 0,
    skippedMessages: 0,
    failedBatches: 0,
    repeated: false,
  };

  constructor(options: Options, scope: Scope) {
    this.#options = options;
    this.#store = options.store;
    this.#scope = scope;
  }

  async ingest(
    input: NewMessage[],
    batchKey?: string,
    onProgress?: Progress,
  ): Promise<IngestResult> {
    const result = this.#result;
    const secret = credentialMessages(input.map((message) => message.text));
    const kept = input.filter(
      ({ role, text }, i) =>
        !secret[i] && text.trim() !== "" && !IGNORED_ROLES.has(role.toLowerCase()),
    );
    const times = kept.map((message) => timeOf(message.at));
    const messages = kept.map(({ role, text }, i) => {
      const time = times[i];
      return time ? { role, text, at: time.at, day: time.day } : { role, text, day: today() };
    });
    const { owner, namespace, session } = this.#scope;
    const digest = createHash("sha256")
      .update(
        JSON.stringify([
          owner,
          namespace,
          session ?? null,
          messages.map(({ role, text }, i) => [role, text, times[i]?.at ?? null]),
        ]),
      )
      .digest("hex");
    const key = batchKey ?? digest;
    const done = await this.#store.batch(this.#scope, key);
    if (done) {
      if (done.digest !== digest) {
        throw new InvalidInputError(
          "This batch_key was already used for other messages. Use a new one, or leave it out.",
        );
      }
      const { added, replaced, links } = done;
      return { ...result, added, replaced, links, repeated: true };
    }

    const hidden = await this.#store.hidden(this.#scope, messages);
    result.skippedMessages = input.length - hidden.filter((isHidden) => !isHidden).length;
    // Stored under the digest, so that running it again after a failure finds the same messages.
    const stored = await this.#store.addMessages(this.#scope, messages, digest, hidden);
    const said = stored
      .map((message, i) => ({
        ...message,
        dated: times[i]?.day,
        notBefore: times[i]?.notBefore ?? "",
      }))
      .filter((_, i) => !hidden[i]);
    // Before learning: what nothing was learned from is found by its words and meaning alone.
    await this.#store.indexMessages(
      this.#scope,
      said.map((message) => message.id),
      await this.#options.embedder.embed(said.map(messageText), "document"),
    );
    let start = 0;
    for (const size of split(said)) {
      await this.#part(said, start, start + size);
      start += size;
      onProgress?.(start, said.length);
    }
    await this.#store.saveBatch(this.#scope, key, {
      added: result.added,
      replaced: result.replaced,
      links: result.links,
      digest,
      prompts: PROMPT_VERSIONS,
    });
    return result;
  }

  /** Undefined if the model gave no usable answer, even after one repair. */
  async #ask<T>(
    prompt: Prompt,
    content: string,
    schema: z.ZodType<T>,
    followUp: ChatMessage[] = [],
  ): Promise<T | undefined> {
    const request: ChatRequest = {
      temperature: 0,
      thinking: false,
      maxTokens: 4000,
      messages: [{ role: "system", content: prompt.text }, { role: "user", content }, ...followUp],
    };
    try {
      const { value, calls } = await completeJson(this.#options.llm, request, schema);
      this.#result.llmCalls += calls;
      return value;
    } catch (error) {
      if (!(error instanceof LlmJsonError)) throw error;
      this.#result.llmCalls += 2;
      this.#options.onWarning(`Ingest: the model's answer to "${prompt.name}" could not be read`);
      return undefined;
    }
  }

  async #part(all: Said[], start: number, end: number): Promise<void> {
    const line = ({ role, dated }: Said) =>
      `${role}${dated ? ` (${weekday(dated)} ${dated})` : ""}: `;
    const lines = [];
    /** Numbers of the messages by people. What an assistant says is never a fact about someone. */
    const people: number[] = [];
    for (let i = Math.max(0, start - CONTEXT_MESSAGES); i < end; i++) {
      const message = all[i] as Said;
      if (i >= start && message.role.toLowerCase() !== "assistant") people.push(i - start + 1);
      lines.push(
        i < start
          ? `earlier. ${line(message)}${JSON.stringify(message.text.slice(-CONTEXT_CHARS))}`
          : `${i - start + 1}. ${line(message)}${JSON.stringify(message.text)}`,
      );
    }
    if (people.length === 0) return;
    // Small models miscount days, so "last Saturday" is looked up instead of worked out.
    const days = new Set(all.slice(start, end).flatMap(({ dated }) => dated ?? []));
    if (days.size <= MAX_CALENDARS) for (const day of days) lines.push(calendar(day));
    const schema = factsSchema(people, end - start);
    let found = await this.#ask(PROMPTS.facts, lines.join("\n"), schema);
    // Small models sometimes answer "no facts" for a whole conversation. Asking the same again often gives the
    // same answer; a reminder helps.
    const chars = people.reduce((sum, n) => sum + (all[start + n - 1]?.text.length ?? 0), 0);
    if (chars >= WORTH_ASKING_AGAIN && found?.messages.every(({ facts }) => facts.length === 0)) {
      const reminder: ChatMessage[] = [
        { role: "assistant", content: JSON.stringify(found) },
        { role: "user", content: LOOK_AGAIN },
      ];
      found = (await this.#ask(PROMPTS.facts, lines.join("\n"), schema, reminder)) ?? found;
    }
    // Unreadable, or nothing at all although much was said: small models do better with less at once.
    const none = found?.messages.every(({ facts }) => facts.length === 0);
    if (end - start >= WORTH_SPLITTING && (!found || (none && chars >= MUST_HOLD_FACTS))) {
      const middle = start + Math.ceil((end - start) / 2);
      await this.#part(all, start, middle);
      await this.#part(all, middle, end);
      return;
    }
    if (!found) {
      this.#result.failedBatches++;
      return;
    }

    const items = found.messages
      .filter(({ number }) => people.includes(number))
      // In the order they were said, so that later statements correct earlier ones.
      .sort((a, b) => a.number - b.number)
      .flatMap(({ number, facts }) => {
        const source = all[start + number - 1] as Said;
        return facts.map((item) => ({
          ...item,
          subject: speaker(item.subject, source.role),
          source,
        }));
      });
    const named = underUser(items);
    const safe = named.filter(({ subject, fact }) => {
      try {
        assertSafeFact(subject, fact);
        return true;
      } catch (error) {
        if (error instanceof CredentialRefusedError) return false;
        throw error;
      }
    });
    const vectors = await this.#options.embedder.embed(
      safe.map(({ subject, fact }) => factText({ subject, body: fact })),
      "document",
    );
    const candidates = safe.map(({ subject, fact, kind, source }, i) => ({
      subject,
      body: fact,
      kind,
      vector: vectors[i] ?? new Float32Array(),
      source,
    }));

    const fresh: { fact: Fact; vector: Float32Array }[] = [];
    for (const candidate of candidates) {
      const fact = await this.#settle(candidate);
      if (fact) fresh.push({ fact, vector: candidate.vector });
    }
    await this.#link(fresh);
  }

  /** Stores the candidate, unless it is known, outdated or forgotten. Returns the new fact, if any. */
  async #settle(candidate: Candidate): Promise<Fact | undefined> {
    const { subject, body, kind, vector } = candidate;
    const scope = this.#scope;
    const sources = [candidate.source.id];
    const said = candidate.source.at;
    const values = { subject, body, kind, origin: "extracted", sources } as const;

    const forgotten = await this.#forgotten(candidate);
    if (forgotten) {
      await this.#store.addSources(scope, forgotten.id, sources);
      return undefined;
    }

    // Another program can change a fact while the model is thinking about it. Then look again.
    for (let attempt = 1; ; attempt++) {
      const same = await this.#store.findSame(scope, subject, body);
      const near = same ? [] : await this.#near(vector);
      const { answer, target } = await this.#decide(candidate, near);

      if (target) {
        const targetSaid = (await this.#store.saidAt(scope, [target.id]))[target.id] ?? "";
        if (answer?.verdict === "same" || said < targetSaid) {
          await this.#store.addSources(scope, target.id, sources);
          return undefined;
        }
        try {
          const fact = await this.#store.replaceFact(scope, target.id, values, vector);
          this.#result.replaced++;
          this.#cameFrom.set(fact.id, candidate.source.id);
          return fact;
        } catch (error) {
          const changed = error instanceof FactReplacedError || error instanceof FactNotFoundError;
          if (!changed || attempt === 3) throw error;
          continue;
        }
      }

      const { fact, duplicate } = await this.#store.addFactOnce(scope, values, vector);
      if (duplicate) {
        await this.#store.addSources(scope, fact.id, sources);
        return undefined;
      }
      this.#result.added++;
      this.#cameFrom.set(fact.id, candidate.source.id);
      return fact;
    }
  }

  /**
   * Which stored fact the candidate repeats or replaces, if any. What someone says in one message does not
   * outdate itself: small models take "started on Monday" for a newer value of "works as a biologist".
   */
  async #decide(
    candidate: Candidate,
    notes: Fact[],
  ): Promise<{ answer?: Verdict | undefined; target?: Fact | undefined }> {
    if (notes.length === 0) return {};
    const answer = await this.#compare(candidate, notes);
    const target = answer && "note" in answer ? notes[answer.note - 1] : undefined;
    const together = (fact: Fact) => this.#cameFrom.get(fact.id) === candidate.source.id;
    if (
      target &&
      answer?.verdict === "replaces" &&
      together(target) &&
      !containsWords(candidate.body, target.body)
    ) {
      const older = notes.filter((fact) => !together(fact));
      return older.length === 0 ? {} : this.#decide(candidate, older);
    }
    return { answer, target };
  }

  #compare({ subject, body }: Candidate, notes: Fact[]) {
    const lines = [
      `New: ${JSON.stringify(factText({ subject, body }))}`,
      ...notes.map((fact, i) => `Note ${i + 1}: ${JSON.stringify(factText(fact))}`),
    ];
    return this.#ask(PROMPTS.conflict, lines.join("\n"), conflictSchema(notes.length));
  }

  /** The forgotten fact that this candidate would bring back, unless it was said again since then. */
  async #forgotten(candidate: Candidate): Promise<Fact | undefined> {
    const { subject, body, vector, source } = candidate;
    const applies = (fact: Fact) => source.notBefore <= (fact.forgottenAt ?? "");
    const exact = await this.#store.findForgotten(this.#scope, subject, body);
    if (exact) return applies(exact) ? exact : undefined;

    const near = await this.#store.nearest(this.#scope, vector, NEIGHBOURS, {
      onlyForgotten: true,
    });
    const ids = near.filter((item) => item.score >= FORGOTTEN_MIN).map((item) => item.id);
    const notes = (await this.#store.facts(this.#scope, ids, { includeAll: true })).filter(applies);
    if (notes.length === 0) return undefined;
    const answer = await this.#compare(candidate, notes);
    const note = answer && "note" in answer ? notes[answer.note - 1] : undefined;
    // "Lives in Pune" may replace a forgotten "lives in Jaipur". "Lives in Jaipur since 2020" may not.
    return note && (answer?.verdict === "same" || containsWords(body, note.body))
      ? note
      : undefined;
  }

  async #near(vector: Float32Array): Promise<Fact[]> {
    const near = await this.#store.nearest(this.#scope, vector, NEIGHBOURS);
    return this.#store.facts(
      this.#scope,
      near.filter((item) => item.score >= this.#options.compareMin).map((item) => item.id),
    );
  }

  async #link(fresh: { fact: Fact; vector: Float32Array }[]): Promise<void> {
    if (fresh.length === 0) return;
    const notes = new Map(fresh.map(({ fact }) => [fact.id, fact]));
    for (const { vector } of fresh) {
      const near = await this.#store.nearest(this.#scope, vector, NEIGHBOURS + 1);
      const facts = await this.#store.facts(
        this.#scope,
        near.map((item) => item.id),
      );
      for (const fact of facts) {
        if (notes.size < Math.max(MAX_LINK_NOTES, fresh.length)) notes.set(fact.id, fact);
      }
    }
    const list = [...notes.values()];
    if (list.length < 2) return;
    const lines = list.map(
      (fact, i) => `${i + 1}. ${i < fresh.length ? "(new) " : ""}${JSON.stringify(factText(fact))}`,
    );
    const answer = await this.#ask(PROMPTS.links, lines.join("\n"), linksSchema(list.length));
    const links = (answer?.links ?? [])
      .filter(({ from, to }) => from !== to && Math.min(from, to) <= fresh.length)
      // Facts about the same subject are found together anyway.
      .filter(({ from, to }) => subjectOf(list[from - 1]) !== subjectOf(list[to - 1]))
      .filter(({ label }) => {
        try {
          assertNoCredentials({ label });
          return true;
        } catch {
          return false;
        }
      })
      .map(({ from, to, label }) => ({
        from: (list[from - 1] as Fact).id,
        to: (list[to - 1] as Fact).id,
        label,
      }));
    this.#result.links += await this.#store.addLinks(this.#scope, links);
  }
}

/** With only a date, the message counts as said at the end of that day, but not surely later than its start. */
function timeOf(at: string | undefined) {
  if (at === undefined) return undefined;
  const day = at.slice(0, 10);
  if (at.length > 10) {
    const time = new Date(at).toISOString();
    return { day, at: time, notBefore: time };
  }
  return { day, at: `${day}T23:59:59.999Z`, notBefore: `${day}T00:00:00.000Z` };
}

/** The date on the calendar of this computer. */
function today(): string {
  const now = new Date();
  const two = (n: number) => String(n).padStart(2, "0");
  return `${now.getFullYear()}-${two(now.getMonth() + 1)}-${two(now.getDate())}`;
}

const DAY_MS = 86_400_000;
/** The week before and after a day, with weekdays. */
function calendar(day: string): string {
  const at = (offset: number) => {
    const date = new Date(Date.parse(`${day}T00:00:00Z`) + offset * DAY_MS);
    // Years beyond 9999 or before 0 have another format, and nobody talks about those.
    const iso = date.toISOString().slice(0, 10);
    return `${weekday(iso)} ${iso}`;
  };
  const list = (from: number) => Array.from({ length: 7 }, (_, i) => at(from + i)).join(", ");
  return `Days before ${day}: ${list(-7)}. Days after: ${list(1)}.`;
}

const weekday = (day: string) =>
  new Date(`${day}T00:00:00Z`).toLocaleDateString("en-US", { weekday: "long", timeZone: "UTC" });

/** Models like to call every speaker "user". In a conversation between people with names that mixes them up. */
const speaker = (subject: string, role: string) =>
  subject.toLowerCase() === "user" && role.toLowerCase() !== "user" ? role : subject;

/**
 * Facts about the user belong under "user", also when they said "I'm Rohan" and the model used the name.
 * Otherwise a later "I quit my job" has nothing to replace.
 */
function underUser<T extends { subject: string; fact: string; source: Said }>(items: T[]): T[] {
  const isUser = (name: string) => name.toLowerCase() === "user";
  const names = new Set<string>();
  for (const { subject, fact, source } of items) {
    if (!isUser(source.role)) continue;
    const name = isUser(subject)
      ? /^(?:is (?:named|called)|(?:first )?name is) ([^,.]{1,60})$/i.exec(fact)?.[1]
      : /^is the user$/i.test(fact) && subject;
    if (name) names.add(name.toLowerCase());
  }
  return items.map((item) => {
    if (!isUser(item.source.role) || !names.has(item.subject.toLowerCase())) return item;
    const fact = /^is the user$/i.test(item.fact) ? `is named ${item.subject}` : item.fact;
    return { ...item, subject: "user", fact };
  });
}

const subjectOf = (fact: Fact | undefined) => fact?.subject.toLowerCase();

/** Sizes of the parts: at most BATCH_MESSAGES messages and BATCH_CHARS characters, but at least one. */
function split(messages: Message[]): number[] {
  const sizes: number[] = [];
  let size = 0;
  let chars = 0;
  for (const { text } of messages) {
    if (size > 0 && (size === BATCH_MESSAGES || chars + text.length > BATCH_CHARS)) {
      sizes.push(size);
      size = 0;
      chars = 0;
    }
    size++;
    chars += text.length;
  }
  if (size > 0) sizes.push(size);
  return sizes;
}

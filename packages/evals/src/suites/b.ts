import { existsSync, readFileSync } from "node:fs";
import { z } from "zod";
import type { Split } from "../../datasets/types.ts";
import type { Model } from "../model.ts";
import { judge } from "../score/judge.ts";
import { tokenF1 } from "../score/text.ts";
import type { System, Talk } from "../systems/types.ts";
import type { Context, Job, Suite } from "./types.ts";

const TOP = 10;
const KINDS: Record<number, string> = {
  1: "multi-hop",
  2: "time",
  3: "open-domain",
  4: "single-hop",
  5: "adversarial",
};

const Turn = z.object({
  speaker: z.string(),
  dia_id: z.string(),
  text: z.string(),
  blip_caption: z.string().optional(),
});
const Question = z.object({
  question: z.string(),
  answer: z.union([z.string(), z.number()]).optional(),
  category: z.number().int().min(1).max(5),
  evidence: z.array(z.string()).default([]),
});
const Sample = z.object({
  sample_id: z.string(),
  conversation: z.looseObject({ speaker_a: z.string(), speaker_b: z.string() }),
  qa: z.array(Question),
});
export type Conversation = {
  id: string;
  speakers: [string, string];
  talks: Talk[];
  questions: {
    id: string;
    kind: string;
    question: string;
    answer: string | null;
    sessions: number[];
  }[];
};

const MONTHS = [
  "january",
  "february",
  "march",
  "april",
  "may",
  "june",
  "july",
  "august",
  "september",
  "october",
  "november",
  "december",
];

/** "1:56 pm on 8 May, 2023" as 2023-05-08. */
export function isoDate(text: string): string {
  const [, day, month, year] = /(\d{1,2}) ([A-Za-z]+),? (\d{4})/.exec(text) ?? [];
  const at = MONTHS.indexOf((month ?? "").toLowerCase());
  if (!day || at < 0) throw new Error(`Unknown date format: ${text}`);
  return `${year}-${String(at + 1).padStart(2, "0")}-${day.padStart(2, "0")}`;
}

/** Reads the published LoCoMo format. */
export function readLocomo(json: string): Conversation[] {
  return z
    .array(Sample)
    .parse(JSON.parse(json))
    .map(({ sample_id: id, conversation, qa }) => {
      const talks: Talk[] = [];
      for (
        let n = 1;
        `session_${n}` in conversation || `session_${n}_date_time` in conversation;
        n++
      ) {
        const turns = z.array(Turn).parse(conversation[`session_${n}`] ?? []);
        talks.push({
          date: isoDate(z.string().parse(conversation[`session_${n}_date_time`])),
          messages: turns.map(({ speaker, text, blip_caption: photo }) => ({
            role: "user",
            name: speaker,
            text: photo ? `${text} [shares a photo: ${photo}]` : text,
          })),
        });
      }
      return {
        id,
        speakers: [conversation.speaker_a, conversation.speaker_b],
        talks,
        questions: qa.map((q, i) => ({
          id: `${id}-q${i + 1}`,
          kind: KINDS[q.category] ?? "other",
          question: q.question,
          answer: q.category === 5 ? null : String(q.answer ?? ""),
          sessions: q.evidence.flatMap((e) =>
            [...e.matchAll(/D(\d+):/g)].map((match) => Number(match[1])),
          ),
        })),
      };
    });
}

/** The same choice every time: sorted by a hash of the id and the seed. */
export function pick<T extends { id: string }>(items: T[], count: number, seed: number): T[] {
  const hash = (id: string) => {
    let h = 2166136261 ^ seed;
    for (const char of id) h = Math.imul(h ^ char.charCodeAt(0), 16777619);
    h = Math.imul(h ^ (h >>> 15), 2246822507);
    return (h ^ (h >>> 13)) >>> 0;
  };
  return [...items]
    .sort((a, b) => hash(a.id) - hash(b.id) || (a.id < b.id ? -1 : 1))
    .slice(0, count);
}

const SEED = 7;
const SIZES = {
  // dev: the start of one conversation that the test split does not use.
  dev: { conversations: 1, sessions: 4, perKind: 8, adversarial: 4 },
  test: { conversations: 5, sessions: Number.POSITIVE_INFINITY, perKind: 5, adversarial: 4 },
};

export function sample(all: Conversation[], split: Split): Conversation[] {
  const { conversations, sessions, perKind, adversarial } = SIZES[split];
  const shuffled = pick(all, all.length, SEED);
  const chosen =
    split === "test" ? shuffled.slice(0, conversations) : shuffled.slice(-conversations);
  return chosen.map((c) => {
    const known = c.questions.filter(
      (q) => q.sessions.length > 0 && q.sessions.every((s) => s <= sessions && s <= c.talks.length),
    );
    return {
      ...c,
      talks: c.talks.slice(0, sessions),
      questions: Object.values(KINDS).flatMap((kind) =>
        pick(
          known.filter((q) => q.kind === kind && q.answer !== ""),
          kind === "adversarial" ? adversarial : perKind,
          SEED,
        ),
      ),
    };
  });
}

function load(file: string): Conversation[] {
  if (!existsSync(file)) {
    throw new Error(`Suite B needs LoCoMo at ${file}. See docs/EVAL_PROTOCOL.md.`);
  }
  return readLocomo(readFileSync(file, "utf8"));
}

async function answer(model: Model, c: Conversation, notes: string, question: string) {
  const reply = await model.chat({
    temperature: 0,
    thinking: false,
    maxTokens: 300,
    messages: [
      {
        role: "system",
        content: `You answer questions about conversations between ${c.speakers.join(" and ")}. Use only the text you are given. Dates in brackets say when something was said, so "yesterday" means the day before that date. Answer with a few words, without explanation. If the text does not contain the answer, say "I don't know".`,
      },
      { role: "user", content: `${notes || "(no text)"}\n\nQuestion: ${question}` },
    ],
  });
  return reply.content;
}

/** Not memory systems, but the two ends of the scale. */
export const FULL_CONTEXT = "full-context";

function job(c: Conversation, system: System | string, context: Context): Job {
  const id = typeof system === "string" ? system : system.id;
  return {
    cells: c.questions.map((q) => ({
      system: id,
      config: "",
      item: q.id,
      category: q.kind,
      repeat: 1,
    })),
    async work(wanted, emit) {
      const { model } = context;
      let notes: (question: string) => Promise<string>;
      let close = async () => undefined as unknown;
      if (typeof system === "string") {
        const whole = c.talks
          .flatMap((t) => t.messages.map((m) => `[${t.date}] ${m.name}: ${m.text}`))
          .join("\n");
        notes = async () => whole;
      } else if (system.id === "none") {
        notes = async () => "";
      } else {
        const { write, search } = system;
        if (!write || !search) throw new Error("This system cannot be searched");
        const client = await system.open(context.space(), { harness: true });
        close = () => client.close();
        try {
          for (const talk of c.talks)
            if (talk.messages.length > 0) await write(client, talk, model);
        } catch (error) {
          await close();
          throw error;
        }
        notes = async (question) =>
          (await search(client, question, { limit: TOP, past: true, whole: true }, model))
            // No dates: the systems give the day of storing, which is not when it was said.
            .map((hit) => hit.text)
            .join("\n");
      }
      try {
        for (const [i, q] of c.questions.entries()) {
          if (!wanted(i)) continue;
          const started = performance.now();
          const text = await notes(q.question);
          const got = await answer(model, c, text, q.question);
          const verdict = await judge(model, {
            question: q.question,
            right: q.answer,
            answer: got,
          });
          emit(i, {
            ms: performance.now() - started,
            scores: {
              correct: verdict.correct,
              ...(q.answer === null ? {} : { f1: tokenF1(got, q.answer) }),
            },
            detail: {
              question: q.question,
              right: q.answer,
              answer: got,
              reason: verdict.reason,
              ...(typeof system === "string" ? {} : { notes: text }),
            },
          });
        }
      } finally {
        await close();
      }
    },
  };
}

export const suiteB: Suite = {
  id: "b",
  systems: ["none", "mem0", "recallkit"],
  data: ({ split, locomo }) => sample(load(locomo), split),
  jobs: (context) =>
    sample(load(context.locomo), context.split).flatMap((c) =>
      [...context.systems, FULL_CONTEXT].map((system) => job(c, system, context)),
    ),
};

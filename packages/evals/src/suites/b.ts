import { existsSync, readFileSync } from "node:fs";
import { z } from "zod";
import type { Split } from "../../datasets/types.ts";
import type { Model } from "../model.ts";
import { judge } from "../score/judge.ts";
import { tokenF1 } from "../score/text.ts";
import type { Hit, System, Talk } from "../systems/types.ts";
import { during, learn } from "./learn.ts";
import type { Context, Job, Suite } from "./types.ts";

/** Characters of search results for one question, about 3,000 tokens. The same for every memory system. */
export const ROOM = 12_000;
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
  dev: { conversations: 1, sessions: 4, perKind: 8, adversarial: 4, seen: [0, 0] },
  // seen: the questions of protocol v1. Their answers were studied to find weaknesses, so they prove nothing any more.
  test: {
    conversations: 5,
    sessions: Number.POSITIVE_INFINITY,
    perKind: 10,
    adversarial: 4,
    seen: [5, 4],
  },
};

export function sample(all: Conversation[], split: Split): Conversation[] {
  const { conversations, sessions, perKind, adversarial, seen } = SIZES[split];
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
      questions: Object.values(KINDS).flatMap((kind) => {
        const [size, skip = 0] =
          kind === "adversarial" ? [adversarial, seen[1]] : [perKind, seen[0]];
        const usable = known.filter((q) => q.kind === kind && q.answer !== "");
        return pick(usable, skip + size, SEED).slice(skip);
      }),
    };
  });
}

function load(file: string): Conversation[] {
  if (!existsSync(file)) {
    throw new Error(`Suite B needs LoCoMo at ${file}. See docs/EVAL_PROTOCOL.md.`);
  }
  return readLocomo(readFileSync(file, "utf8"));
}

/** Chosen on conversations that the test split does not use. The same for every system. */
const RULES = (
  speakers: string,
) => `You answer questions about conversations between ${speakers}. Use only the text you are given, and common knowledge.
- The text can hold learned facts and original messages, with the dates on which something was said. Square brackets after a message say what words like "last week" meant on that day. If two things disagree, the later one is right.
- Give real dates, never "last week" or "next month".
- If the question asks for several things, name all that the text supports.
- If the question asks what is likely, what somebody would do or be like, or something that can be worked out ("Would ...", "What might ...", "Which game is it"), give the most likely answer from the hints in the text, with the reason in a few words. Do not answer "I don't know" to these.
- Answer at the level that is asked: if a country is asked, name the country, not only the city.
- Ignore spelling mistakes and small slips in the question, such as a misspelt name.
- But if the question says that somebody did or has something, and the text says that it was the other person or that it never happened, do not answer as if it were true. Say who it was, for example "That was Ann, not Ben: ...".
- Otherwise answer with a few words. Say "I don't know" only if nothing in the text helps.`;

/** The best results that fit, each of them whole. */
export function fitting(results: string[], room: number): string[] {
  let used = 0;
  const end = results.findIndex((text) => {
    used += text.length;
    return used > room;
  });
  return end < 0 ? results : results.slice(0, end);
}

/** With the day in front, as in the whole conversation. Every talk is learned on its own day. */
export const dated = ({ text, on }: Hit) => (on === undefined ? text : `[${on}] ${text}`);

export async function answer(model: Model, c: Conversation, notes: string, question: string) {
  const reply = await model.chat({
    temperature: 0,
    thinking: false,
    maxTokens: 300,
    messages: [
      {
        role: "system",
        content: RULES(c.speakers.join(" and ")),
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
        const { search } = system;
        if (!search) throw new Error("This system cannot be searched");
        const space = context.space();
        await learn(system, space, c.talks, model);
        const last = c.talks.at(-1);
        const client = await system.open(last ? { ...space, clock: during(last) } : space, {
          harness: true,
        });
        close = () => client.close();
        const options = { limit: system.most ?? 10, past: true, whole: true };
        notes = async (question) => {
          const hits = await search(client, question, options, model);
          return fitting(hits.map(dated), ROOM).join("\n");
        };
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
  systems: ["none", "mem0", "memlantern"],
  data: ({ split, locomo }) => sample(load(locomo), split),
  jobs: (context) =>
    sample(load(context.locomo), context.split).flatMap((c) =>
      [...context.systems, FULL_CONTEXT].map((system) => job(c, system, context)),
    ),
};

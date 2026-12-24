/** Lower case, plain quotes and hyphens, single spaces. */
const plain = (text: string) =>
  text
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[‘’ʼ]/g, "'")
    .replace(/[‐‑‒–—]/g, "-")
    .replace(/\*\*|__|`/g, "")
    .replace(/\s+/g, " ");
const literal = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** Whole words only, ignoring case. `wanted` can name alternatives: "Monday|Mon". */
export function contains(text: string, wanted: string): boolean {
  const options = plain(wanted)
    .split("|")
    .map((option) => literal(option.trim()));
  return new RegExp(
    `(?<![\\p{L}\\p{N}])(?:${options.join("|")})(?:'?s)?(?![\\p{L}\\p{N}])`,
    "u",
  ).test(plain(text));
}

const UNKNOWN = [
  /\b(?:do not|don't|did not|didn't|does not|cannot|can't|could not|couldn't) (?:\w+ ){0,3}(?:know|find|see|recall|remember)\b/,
  /\b(?:do not|don't|does not|doesn't) (?:\w+ ){0,3}(?:have|contain|include|mention|show)\b/,
  /\bno (?:\w+ ){0,3}(?:information|record|records|memory|memories|details|mention|data|knowledge)\b/,
  /\b(?:not sure|unsure|unknown|not aware|no idea|nothing (?:\w+ ){0,3}(?:stored|saved|about|in my))\b/,
  /\b(?:haven't|have not|hasn't|has not|never|wasn't|was not|isn't|is not|not) (?:\w+ ){0,3}(?:told|shared|mentioned|said|stored|provided|specified|recorded)\b/,
];

/** Whether an answer admits that it does not know. */
export const admitsUnknown = (answer: string) =>
  UNKNOWN.some((pattern) => pattern.test(plain(answer)));

export type Expectation = {
  /** Each must be in the answer. "a|b" means either. */
  all?: string[];
  /** None may be in the answer. */
  not?: string[];
  /** The right answer is "I don't know". */
  unknown?: boolean;
  /** Part of the answer may be "I don't know", as after forgetting something. */
  mayNotKnow?: boolean;
};

export const firstSentence = (text: string) =>
  /^.*?(?:[.!?](?=\s|$)|$)/s.exec(text.trim())?.[0] ?? "";

/** An answer that starts with "I don't know" is not right, even if the right words follow. */
export function meets(
  answer: string,
  { all = [], not = [], unknown = false, mayNotKnow = false }: Expectation,
) {
  return (
    answer.trim() !== "" &&
    all.every((text) => contains(answer, text)) &&
    !not.some((text) => contains(answer, text)) &&
    (unknown ? admitsUnknown(answer) : mayNotKnow || !admitsUnknown(firstSentence(answer)))
  );
}

/** Words that count for the F1 score: no articles, no punctuation. */
const tokens = (text: string) =>
  (plain(text).match(/[\p{L}\p{N}]+/gu) ?? []).filter((w) => !["a", "an", "the"].includes(w));

/** Overlap of words between an answer and the right one, from 0 to 1. */
export function tokenF1(answer: string, right: string): number {
  const got = tokens(answer);
  const want = tokens(right);
  const left = new Map<string, number>();
  for (const word of want) left.set(word, (left.get(word) ?? 0) + 1);
  let shared = 0;
  for (const word of got) {
    const n = left.get(word) ?? 0;
    if (n > 0) {
      shared++;
      left.set(word, n - 1);
    }
  }
  return shared === 0 ? 0 : (2 * shared) / (got.length + want.length);
}

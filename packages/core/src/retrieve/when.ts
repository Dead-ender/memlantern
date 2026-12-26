const DAY = 86_400_000;
const WEEKDAYS = ["sunday", "monday", "tuesday", "wednesday", "thursday", "friday", "saturday"];
const NUMBERS = "a two three four five six seven eight nine ten eleven twelve".split(" ");
/** Longer ago than this is more likely a figure of speech or a mistake. */
const MAX_COUNT = 1000;

/** "Over the last year" is a stretch of time, and "my last year of college" is a part of something else. */
const NOT_THE = "(?<!\\bthe )";

const RELATIVE = new RegExp(
  `\\b(?:(?:the )?day before yesterday|yesterday|tomorrow|last night|${NOT_THE}(?:(?:last|this past|this|next) (?:week|month|year)|(?:last|this past|this) weekend|last (?:${WEEKDAYS.join("|")}))(?! of\\b)|(?:an|one|${NUMBERS.join("|")}|\\d{1,4}) (?:day|week|month|year)s? ago)\\b`,
  "gi",
);

const iso = (time: number) => new Date(time).toISOString().slice(0, 10);

/**
 * What "last week" or "two days ago" meant on the day it was said, such as "yesterday = 2023-11-06". Models that
 * read old messages get this wrong surprisingly often, and a calendar never does. Only English, and only words
 * with one meaning.
 */
export function when(text: string, at: string): string[] {
  const said = Date.parse(`${at.slice(0, 10)}T00:00:00.000Z`);
  if (Number.isNaN(said)) return [];
  const found = new Map<string, string>();
  for (const [words] of text.matchAll(RELATIVE)) {
    const key = words.toLowerCase();
    const day = found.has(key) ? undefined : meaning(key, said);
    if (day !== undefined) found.set(key, `${words} = ${day}`);
  }
  return [...found.values()];
}

function meaning(words: string, said: number): string | undefined {
  const day = (days: number) => iso(said + days * DAY);
  if (words.endsWith("day before yesterday")) return day(-2);
  if (words === "yesterday" || words === "last night") return day(-1);
  if (words === "tomorrow") return day(1);

  const date = new Date(said);
  const month = (months: number) =>
    iso(Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + months, 1)).slice(0, 7);
  const year = (years: number) => String(date.getUTCFullYear() + years);

  const [first = "", unit = ""] = words.replace("this past", "past").split(" ");
  if (words.endsWith(" ago")) {
    const count =
      first === "an" || first === "one" ? 1 : NUMBERS.indexOf(first) + 1 || Number(first);
    if (count > MAX_COUNT) return undefined;
    if (unit.startsWith("day")) return day(-count);
    if (unit.startsWith("week")) return `around ${day(-7 * count)}`;
    return `around ${unit.startsWith("month") ? month(-count) : year(-count)}`;
  }
  const weekday = WEEKDAYS.indexOf(unit);
  if (weekday >= 0) return day(-((date.getUTCDay() - weekday + 7) % 7 || 7));

  // Weeks start on Monday.
  const monday = -((date.getUTCDay() + 6) % 7);
  const step = first === "next" ? 1 : first === "this" ? 0 : -1;
  if (unit === "week") return `${day(monday + 7 * step)} to ${day(monday + 7 * step + 6)}`;
  if (unit === "weekend") return `${day(monday + 7 * step + 5)} to ${day(monday + 7 * step + 6)}`;
  return unit === "month" ? month(step) : year(step);
}

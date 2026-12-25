/** Words that match almost every English sentence. Ignored when the query has anything else in it. */
const COMMON = new Set(
  "a an and are as at be been but by can did do does for from had has have he her his how i if in into is it its me my not of on or our she so that the their them they this to was we were what when where which who whom why will with would you your".split(
    " ",
  ),
);
const MAX_TERMS = 64;

/** Search terms from free text: no operators, no duplicates. */
export function searchTerms(query: string): string[] {
  const words = query
    .normalize("NFC")
    .replace(/["\p{Cc}]/gu, " ")
    .split(/\s+/)
    .filter((word) => /[\p{L}\p{N}]/u.test(word));
  const unique = [...new Set(words)];
  const telling = unique.filter(
    (word) => !COMMON.has(word.toLowerCase().replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, "")),
  );
  return (telling.length > 0 ? telling : unique).slice(0, MAX_TERMS);
}

/** Whether every word of `part` is also in `text`. */
export function containsWords(text: string, part: string): boolean {
  const words = (value: string) => value.toLowerCase().match(/[\p{L}\p{M}\p{N}]+/gu) ?? [];
  const all = new Set(words(text));
  return words(part).every((word) => all.has(word));
}

/** Used to notice that the same fact is stored twice. */
export function sameKey(subject: string, body: string): string {
  const clean = (text: string) => text.normalize("NFC").toLowerCase().replace(/\s+/g, " ").trim();
  return `${clean(subject)}\n${clean(body)}`;
}

/**
 * The words of a text as SQLite's full-text search cuts them: letters, digits and vowel signs, in lower case and
 * without the accents of Latin letters.
 */
export function cutWords(text: string): string[] {
  const plain = text
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .normalize("NFC")
    .toLowerCase();
  return plain.match(/[\p{L}\p{N}\p{Co}\p{M}]+/gu) ?? [];
}

/** Whether the words of `part` stand in `text`, next to each other and in this order. */
export function containsPhrase(text: string, part: string): boolean {
  const words = cutWords(part);
  return words.length > 0 && ` ${cutWords(text).join(" ")} `.includes(` ${words.join(" ")} `);
}

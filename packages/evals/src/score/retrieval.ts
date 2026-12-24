import { contains } from "./text.ts";

export type RetrievalScore = {
  /** Share of the expected strings found in the results. */
  recall: number;
  /** One divided by the place of the first useful result. */
  mrr: number;
  ndcg: number;
  /** A result gives the old value and not the new one. */
  stale: boolean;
};

export function scoreRetrieval(
  results: string[],
  expect: string[],
  mustNot: string[],
): RetrievalScore {
  const useful = results.map((text) => expect.some((wanted) => contains(text, wanted)));
  const missing = expect.filter((wanted) => !results.some((text) => contains(text, wanted))).length;
  const first = useful.indexOf(true);
  const gain = (place: number) => 1 / Math.log2(place + 2);
  const dcg = useful.reduce((sum, hit, i) => sum + (hit ? gain(i) : 0), 0);
  // The best order has every useful result first and nothing missing.
  let ideal = 0;
  const best = useful.filter(Boolean).length + missing;
  for (let i = 0; i < best; i++) ideal += gain(i);
  return {
    recall: expect.length === 0 ? 0 : (expect.length - missing) / expect.length,
    mrr: first < 0 ? 0 : 1 / (first + 1),
    ndcg: ideal === 0 ? 0 : dcg / ideal,
    stale: results.some(
      (text, i) => !useful[i] && mustNot.some((unwanted) => contains(text, unwanted)),
    ),
  };
}

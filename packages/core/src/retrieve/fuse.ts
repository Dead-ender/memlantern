import type { Ranked } from "../store/types.ts";

export type Fused<R extends string = string> = { id: string; score: number; foundBy: R[] };

/** How much each search counts. Chosen on 499 LoCoMo questions, confirmed on 233 others. */
const SHARES = { vector: 0.5, keyword: 0.5, links: 0.5 };
type Search = keyof typeof SHARES;

/**
 * Adds up how strong each match is, compared with the best match of the same search. Ranks alone (reciprocal rank
 * fusion) lost that: a weak match counted almost as much as a strong one. Similarities start at the weakest
 * candidate, because unrelated texts are far from zero. Ties keep the order of the lists.
 */
export function fuse(lists: Partial<Record<Search, Ranked[]>>): Fused<Search>[] {
  const found = new Map<string, Fused<Search>>();
  for (const [name, items] of Object.entries(lists) as [Search, Ranked[]][]) {
    const scores = new Map(items.map((item) => [item.id, item.score]));
    const top = Math.max(...scores.values());
    const zero = name === "vector" ? Math.min(...scores.values()) : 0;
    for (const [id, score] of scores) {
      const entry = found.get(id) ?? { id, score: 0, foundBy: [] };
      entry.score += SHARES[name] * (top > zero ? (score - zero) / (top - zero) : 1);
      entry.foundBy.push(name);
      found.set(id, entry);
    }
  }
  return [...found.values()].sort((a, b) => b.score - a.score);
}

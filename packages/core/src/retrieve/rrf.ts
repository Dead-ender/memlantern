export type Fused<R extends string = string> = { id: string; score: number; foundBy: R[] };

/**
 * Reciprocal Rank Fusion: score(d) = sum of 1 / (k + rank of d in each list).
 * Cormack, Clarke and Buettcher, SIGIR 2009. Ties keep the order of the lists.
 */
export function rrf<R extends string>(lists: Partial<Record<R, string[]>>, k = 60): Fused<R>[] {
  const found = new Map<string, Fused<R>>();
  for (const [name, ids] of Object.entries(lists) as [R, string[]][]) {
    [...new Set(ids)].forEach((id, index) => {
      const entry = found.get(id) ?? { id, score: 0, foundBy: [] };
      entry.score += 1 / (k + index + 1);
      entry.foundBy.push(name);
      found.set(id, entry);
    });
  }
  return [...found.values()].sort((a, b) => b.score - a.score);
}

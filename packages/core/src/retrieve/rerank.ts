import type { Reranker } from "../rerank/types.ts";
import { withSpan } from "../telemetry.ts";

export type Reranked<T> = { item: T; score: number | undefined };

/** Best first. If the reranker fails, the order stays as it is and there are no scores. */
export async function rerank<T>(
  reranker: Reranker,
  query: string,
  items: T[],
  text: (item: T) => string,
  onWarning: (message: string) => void,
): Promise<Reranked<T>[]> {
  const asTheyAre = items.map((item) => ({ item, score: undefined }));
  if (items.length < 2) return asTheyAre;
  try {
    const scores = await withSpan("rerank", { count: items.length }, () =>
      reranker.score(query, items.map(text)),
    );
    if (scores.length !== items.length || !scores.every(Number.isFinite)) {
      throw new Error("wrong number of scores");
    }
    return items
      .map((item, i) => ({ item, score: scores[i] as number }))
      .sort((a, b) => b.score - a.score);
  } catch (error) {
    onWarning(
      `Reranking failed (${error instanceof Error ? error.name : "Error"}); using the fused order`,
    );
    return asTheyAre;
  }
}

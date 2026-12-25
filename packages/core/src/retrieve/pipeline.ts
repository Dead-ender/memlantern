import type { Embedder } from "../embed/types.ts";
import type { Reranker } from "../rerank/types.ts";
import type { Ranked, Store } from "../store/types.ts";
import { withSpan } from "../telemetry.ts";
import type { Fact, Scope } from "../types.ts";
import { aboutTheUser } from "./person.ts";
import { rrf } from "./rrf.ts";

export type Retriever = "vector" | "keyword" | "links";
export type Recalled = Fact & {
  foundBy: Retriever[];
  score: number;
  /** The words the fact was learned from, if it came from a conversation and they are still right. */
  heard?: { role: string; text: string; at: string };
  /** What the fact that it replaced said, unless that was forgotten. */
  before?: string;
};

export type RetrieveOptions = {
  limit: number;
  includeReplaced: boolean;
  retrievers: Retriever[];
  reranker: Reranker | undefined;
  /** Called when reranking fails. The fused order is used instead. */
  onWarning: (message: string) => void;
};

/** How many facts each search returns before fusion. */
const CANDIDATES = 50;
/** How many of the best hits are followed along their links. */
const LINK_SEEDS = 5;
/** How many fused facts are reranked. */
const RERANK_POOL = 20;

export const factText = (fact: { subject: string; body: string }) =>
  `${fact.subject}: ${fact.body}`;
const ids = (ranked: Ranked[]) => ranked.map((item) => item.id);

export async function retrieve(
  store: Store,
  embedder: Embedder,
  scope: Scope,
  query: string,
  options: RetrieveOptions,
): Promise<Recalled[]> {
  const { limit, includeReplaced, retrievers, reranker } = options;
  const searchOptions = { includeReplaced };
  // Only for the vectors: rerankers did better with the question as it was asked, and as a search word, "user" would match almost every fact.
  const meaning = aboutTheUser(query);
  const byVector = async () => {
    const [vector] = await embedder.embed([meaning], "query");
    return vector ? ids(await store.nearest(scope, vector, CANDIDATES, searchOptions)) : [];
  };
  const [vector, keyword] = await Promise.all([
    retrievers.includes("vector") ? byVector() : [],
    retrievers.includes("keyword")
      ? store.keyword(scope, query, CANDIDATES, searchOptions).then(ids)
      : [],
  ]);
  const seeds = rrf({ vector, keyword })
    .slice(0, LINK_SEEDS)
    .map((item) => item.id);
  const links =
    retrievers.includes("links") && seeds.length > 0
      ? ids(await store.linked(scope, seeds, CANDIDATES, searchOptions))
      : [];

  const fused = rrf<Retriever>({ vector, keyword, links }).slice(0, Math.max(limit, RERANK_POOL));
  const facts = new Map(
    (
      await store.facts(
        scope,
        fused.map((item) => item.id),
        { includeAll: includeReplaced },
      )
    ).map((fact) => [fact.id, fact]),
  );
  // A fact can be forgotten between the search and this point.
  const found = fused.flatMap(({ id, score, foundBy }) => {
    const fact = facts.get(id);
    return fact && fact.state !== "forgotten" ? [{ ...fact, foundBy, score }] : [];
  });
  const best = (reranker ? await rerank(reranker, query, found, options.onWarning) : found).slice(
    0,
    limit,
  );
  const [heard, replaced] = await Promise.all([
    store.heard(
      scope,
      best.map((fact) => fact.id),
      searchOptions,
    ),
    store.facts(
      scope,
      best.flatMap((fact) => fact.replaces ?? []),
      { includeAll: true },
    ),
  ]);
  const earlier = new Map(
    replaced.filter((fact) => fact.state === "replaced").map((fact) => [fact.id, fact.body]),
  );
  return best.map((fact) => {
    const message = heard[fact.id];
    const before = fact.replaces === null ? undefined : earlier.get(fact.replaces);
    return {
      ...fact,
      ...(message
        ? {
            heard: { role: message.role, text: shorten(message.text, HEARD_CHARS), at: message.at },
          }
        : {}),
      ...(before === undefined ? {} : { before: shorten(before, BEFORE_CHARS) }),
    };
  });
}

const HEARD_CHARS = 500;
const BEFORE_CHARS = 200;
const shorten = (text: string, max: number) => {
  const chars = [...text];
  return chars.length > max ? `${chars.slice(0, max).join("")}…` : text;
};

async function rerank(
  reranker: Reranker,
  query: string,
  found: Recalled[],
  onWarning: (message: string) => void,
): Promise<Recalled[]> {
  if (found.length < 2) return found;
  try {
    const scores = await withSpan("rerank", { count: found.length }, () =>
      reranker.score(query, found.map(factText)),
    );
    if (scores.length !== found.length || !scores.every(Number.isFinite)) {
      throw new Error("wrong number of scores");
    }
    return found
      .map((fact, i) => ({ ...fact, score: scores[i] as number }))
      .sort((a, b) => b.score - a.score);
  } catch (error) {
    onWarning(
      `Reranking failed (${error instanceof Error ? error.name : "Error"}); using the fused order`,
    );
    return found;
  }
}

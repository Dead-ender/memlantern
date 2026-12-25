import { containsPhrase, cutWords } from "../store/text.ts";
import type { Store } from "../store/types.ts";
import type { Fact, Scope } from "../types.ts";
import type { Recalled } from "./pipeline.ts";

/** How many of the best results are followed. */
const FOLLOWED = 3;
/** A name that is in more facts than this does not tell which of them belongs here. */
const MAX_MENTIONS = 3;
const CANDIDATES = 50;

const isUser = (subject: string) => cutWords(subject).join(" ") === "user";
const same = (a: string, b: string) => cutWords(a).join(" ") === cutWords(b).join(" ");

/** Facts that name the subject of this one, and facts about somebody that this one names. */
async function connected(store: Store, scope: Scope, fact: Fact): Promise<Fact[]> {
  const search = async (text: string, belongs: (other: Fact) => boolean) => {
    const ids = (await store.keyword(scope, text, CANDIDATES)).map((item) => item.id);
    const others = (await store.facts(scope, ids)).filter(
      (other) => !same(other.subject, fact.subject) && belongs(other),
    );
    return others.length <= MAX_MENTIONS ? others : [];
  };
  const [about, named] = await Promise.all([
    isUser(fact.subject)
      ? []
      : search(fact.subject, (other) => containsPhrase(other.body, fact.subject)),
    search(
      fact.body,
      (other) => !isUser(other.subject) && containsPhrase(fact.body, other.subject),
    ),
  ]);
  return [...about, ...named];
}

/**
 * "When is my dentist closed?" needs two facts: "Dr. Marwick: is closed on Wednesdays" and "user: dentist is
 * Dr. Marwick". The second does not look like the question, so no search finds it. Here the best results bring
 * the fact they are connected to. It takes the place of the weakest result.
 */
export async function connect(
  store: Store,
  scope: Scope,
  ranked: Recalled[],
  limit: number,
): Promise<Recalled[]> {
  const results = ranked.slice(0, limit);
  const best = results.slice(0, FOLLOWED);
  const partners = await Promise.all(best.map((fact) => connected(store, scope, fact)));
  const needed = new Set([...best, ...partners.flat()].map((fact) => fact.id));
  for (const [i, fact] of best.entries()) {
    const partner = partners[i]?.[0];
    if (!partner || results.some((result) => result.id === partner.id)) continue;
    if (results.length >= limit) {
      const weakest = results.findLastIndex((result) => !needed.has(result.id));
      if (weakest < 0) continue;
      results.splice(weakest, 1);
    }
    const place = results.findIndex((result) => result.id === fact.id) + 1;
    results.splice(place, 0, { ...partner, foundBy: ["links"], score: fact.score });
  }
  return results;
}

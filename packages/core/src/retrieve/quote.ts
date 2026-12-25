import type { Embedder } from "../embed/types.ts";
import type { Reranker } from "../rerank/types.ts";
import type { Quote, Store } from "../store/types.ts";
import type { Message, Scope } from "../types.ts";
import { fuse } from "./fuse.ts";
import { aboutTheUser } from "./person.ts";
import { rerank } from "./rerank.ts";
import { messageText, SAID_CHARS, shorten } from "./shorten.ts";

/** How many messages each search returns before fusion. */
const CANDIDATES = 50;
/** How many messages the reranker reads, which is also the most that can be asked for. Reading 40 took twice as
 * long and found no more in one half of the questions. */
const POOL = 20;

export type QuoteOptions = {
  limit: number;
  includeReplaced: boolean;
  reranker: Reranker | undefined;
  onWarning: (message: string) => void;
  /** Messages that are shown already. */
  shown: Pick<Message, "role" | "text" | "at">[];
};

/**
 * Finds messages by meaning and by words and lets the reranker choose. Each brings its reply: five with replies
 * held the answer more often than ten without (499 LoCoMo questions, confirmed on 233 others).
 */
export async function quote(
  store: Store,
  embedder: Embedder,
  scope: Scope,
  query: string,
  { limit, includeReplaced, reranker, onWarning, shown }: QuoteOptions,
): Promise<Quote[]> {
  const opts = { includeReplaced };
  const keyword = await store.messagesByWords(scope, query, CANDIDATES, opts);
  const meaning = aboutTheUser(query);
  const [asked] = await embedder.embed([meaning], "query");
  const vector = asked ? await store.messagesByMeaning(scope, asked, CANDIDATES, opts) : [];
  const ids = fuse({ vector, keyword })
    .slice(0, POOL)
    .map((item) => item.id);
  const found = (await store.quotes(scope, ids, opts)).map(({ message, reply }) => ({
    message: cut(message),
    ...(reply ? { reply: cut(reply) } : {}),
  }));
  const text = ({ message }: Quote) => messageText(message);
  const ranked = reranker
    ? (await rerank(reranker, meaning, found, text, onWarning)).map(({ item }) => item)
    : found;
  const key = ({ role, text, at }: Pick<Message, "role" | "text" | "at">) =>
    JSON.stringify([role, text, at]);
  const known = new Set(shown.map(key));
  const quotes: Quote[] = [];
  for (const item of ranked) {
    if (quotes.length === limit) break;
    const words = [item.message, ...(item.reply ? [item.reply] : [])].map(key);
    if (words.every((word) => known.has(word))) continue;
    for (const word of words) known.add(word);
    quotes.push(item);
  }
  return quotes;
}

const cut = (message: Message): Message => ({
  ...message,
  text: shorten(message.text, SAID_CHARS),
});

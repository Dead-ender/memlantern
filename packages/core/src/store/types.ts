import type { Fact, FactKind, FactOrigin, Message, Scope } from "../types.ts";

export type NewFact = {
  subject: string;
  body: string;
  kind: FactKind;
  origin: FactOrigin;
  /** Ids of the messages this fact came from. They are hidden when the fact is forgotten. */
  sources?: string[];
};
export type NewLink = { from: string; to: string; label: string };
export type NewMessage = { role: string; text: string; at?: string; day?: string };
/** What somebody said in a conversation, and the message after it, which often holds the answer. */
export type Quote = { message: Message; reply?: Message };
export type Ranked = { id: string; score: number };
export type BatchResult = { added: number; replaced: number; links: number };
/** `digest` identifies the messages of the batch, `prompts` the prompt versions used on them. */
export type SavedBatch = BatchResult & { digest: string; prompts: string };
export type SearchOptions = { includeReplaced?: boolean };
/** `onlyForgotten` is for `ingest`, which must notice when a forgotten fact comes back. */
export type NearestOptions = SearchOptions & { onlyForgotten?: boolean };
/** `asked`: the user wants it gone, earlier versions too. `wrong`: only this fact was a mistake. */
export type ForgetReason = "asked" | "wrong";
/** With `audit`, everything in the namespace: forgotten facts and all sessions. For the user only. */
export type ExportOptions = { audit?: boolean };

/**
 * All access to stored data. Every method takes a scope and never sees beyond it.
 * Facts written with a session are visible only when the same session is given.
 */
export interface Store {
  /** Without `meta`, for commands that need no vectors: opens an existing database as it is. */
  open(meta?: { embedModel: string; embedDim: number }): Promise<void>;
  addFact(scope: Scope, fact: NewFact, vector: Float32Array): Promise<Fact>;
  /** Like `addFact`, but returns the stored fact if `findSame` finds one, also under simultaneous calls. */
  addFactOnce(
    scope: Scope,
    fact: NewFact,
    vector: Float32Array,
  ): Promise<{ fact: Fact; duplicate: boolean }>;
  /**
   * One transaction. The new fact keeps the session of the old one. If the same words are already stored,
   * that fact is returned instead of a double, and the two histories are joined.
   */
  replaceFact(scope: Scope, oldId: string, fact: NewFact, vector: Float32Array): Promise<Fact>;
  /** A current fact with the same words, ignoring case and spacing. */
  findSame(scope: Scope, subject: string, body: string): Promise<Fact | null>;
  /** The last forgotten fact with the same words, in any session, unless they are current again. */
  findForgotten(scope: Scope, subject: string, body: string): Promise<Fact | null>;
  /** Adds messages a fact also comes from. If the fact is already forgotten, they are hidden at once. */
  addSources(scope: Scope, factId: string, messageIds: string[]): Promise<void>;
  /** When each fact was last said: the time of its newest source message, or when it was stored. */
  saidAt(scope: Scope, ids: string[]): Promise<Record<string, string>>;
  /**
   * The newest message each fact came from. Left out if another fact from that message is no longer true or
   * was forgotten, because its words would bring that back. With `includeReplaced`, only forgotten ones count.
   */
  heard(scope: Scope, ids: string[], opts?: SearchOptions): Promise<Record<string, Message>>;
  /** False if there was nothing to forget. Works for any session in the namespace. */
  forgetFact(scope: Scope, id: string, why: ForgetReason): Promise<boolean>;
  /** A fact in any state and session of the namespace. */
  findFact(scope: Scope, id: string): Promise<Fact | null>;
  /**
   * Forgets a current fact, and stores the part of it that stays, in one step. The part has no
   * connection to the old fact or its messages. Null if there is no such current fact.
   */
  forgetPart(
    scope: Scope,
    id: string,
    why: ForgetReason,
    keep: string,
    vector: Float32Array,
  ): Promise<Fact | null>;
  /**
   * Really deletes forgotten facts of the namespace and their source messages. Returns how many facts.
   * Throws if traces may remain on disk; calling it again finishes the job.
   */
  purge(scope: Scope): Promise<number>;
  /** By cosine similarity, best first. */
  nearest(scope: Scope, vector: Float32Array, n: number, opts?: NearestOptions): Promise<Ranked[]>;
  keyword(scope: Scope, query: string, n: number, opts?: SearchOptions): Promise<Ranked[]>;
  /** Facts one link away from the given ones, in the order of `ids`. */
  linked(scope: Scope, ids: string[], n: number, opts?: SearchOptions): Promise<Ranked[]>;
  /** In the order of `ids`. Without `includeAll`, only current facts. */
  facts(scope: Scope, ids: string[], opts?: { includeAll?: boolean }): Promise<Fact[]>;
  /** Skips links to facts that are missing or not visible. Returns how many were new. */
  addLinks(scope: Scope, links: NewLink[]): Promise<number>;
  links(scope: Scope, opts?: ExportOptions): Promise<NewLink[]>;
  /**
   * Adding the same batch again returns the messages already stored. Messages marked in `hide` are stored
   * hidden, which keeps the positions of the others.
   */
  addMessages(
    scope: Scope,
    messages: NewMessage[],
    batchKey: string,
    hide?: boolean[],
  ): Promise<Message[]>;
  /**
   * For each message: is it a source of a forgotten fact, in any session of the namespace? Without a time,
   * the role and text decide. With a time, it must match too: the same words said later are new.
   */
  hidden(scope: Scope, messages: NewMessage[]): Promise<boolean[]>;
  searchMessages(scope: Scope, query: string, n: number): Promise<Message[]>;
  /** Lets messages be found by meaning. Messages that have a vector already keep it. */
  indexMessages(scope: Scope, ids: string[], vectors: Float32Array[]): Promise<void>;
  /**
   * Messages for `recall`, best first. Stricter than `searchMessages`: left out are messages that a replaced
   * fact came from, unless `includeReplaced` is set, and messages that mention something forgotten. To tell
   * those, `forgetFact` and `forgetPart` mark every message with a word of the forgotten fact that no current
   * fact uses, or with all words of it.
   */
  messagesByWords(scope: Scope, query: string, n: number, opts?: SearchOptions): Promise<Ranked[]>;
  messagesByMeaning(
    scope: Scope,
    vector: Float32Array,
    n: number,
    opts?: SearchOptions,
  ): Promise<Ranked[]>;
  /** These messages in the order of `ids`, with their replies. The same ones are left out. */
  quotes(scope: Scope, ids: string[], opts?: SearchOptions): Promise<Quote[]>;
  batch(scope: Scope, key: string): Promise<SavedBatch | null>;
  saveBatch(scope: Scope, key: string, batch: SavedBatch): Promise<void>;
  exportAll(scope: Scope, opts?: ExportOptions): Promise<Fact[]>;
  close(): Promise<void>;
}

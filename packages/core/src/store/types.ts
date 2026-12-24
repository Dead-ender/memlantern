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
export type NewMessage = { role: string; text: string; at?: string };
export type Ranked = { id: string; score: number };
export type BatchResult = { added: number; replaced: number; links: number };
export type SearchOptions = { includeReplaced?: boolean };
/** `asked`: the user wants it gone, earlier versions too. `wrong`: only this fact was a mistake. */
export type ForgetReason = "asked" | "wrong";
/** With `audit`, everything in the namespace: forgotten facts and all sessions. For the user only. */
export type ExportOptions = { audit?: boolean };

/**
 * All access to stored data. Every method takes a scope and never sees beyond it.
 * Facts written with a session are visible only when the same session is given.
 */
export interface Store {
  open(meta: { embedModel: string; embedDim: number }): Promise<void>;
  addFact(scope: Scope, fact: NewFact, vector: Float32Array): Promise<Fact>;
  /** Like `addFact`, but returns the stored fact if `findSame` finds one, also under simultaneous calls. */
  addFactOnce(
    scope: Scope,
    fact: NewFact,
    vector: Float32Array,
  ): Promise<{ fact: Fact; duplicate: boolean }>;
  /** One transaction. The new fact keeps the session of the old one. */
  replaceFact(scope: Scope, oldId: string, fact: NewFact, vector: Float32Array): Promise<Fact>;
  /** A current fact with the same words, ignoring case and spacing. */
  findSame(scope: Scope, subject: string, body: string): Promise<Fact | null>;
  /** False if there was nothing to forget. Works for any session in the namespace. */
  forgetFact(scope: Scope, id: string, why: ForgetReason): Promise<boolean>;
  /**
   * Really deletes forgotten facts of the namespace and their source messages. Returns how many facts.
   * Throws if traces may remain on disk; calling it again finishes the job.
   */
  purge(scope: Scope): Promise<number>;
  /** By cosine similarity, best first. */
  nearest(scope: Scope, vector: Float32Array, n: number, opts?: SearchOptions): Promise<Ranked[]>;
  keyword(scope: Scope, query: string, n: number, opts?: SearchOptions): Promise<Ranked[]>;
  /** Facts one link away from the given ones, in the order of `ids`. */
  linked(scope: Scope, ids: string[], n: number, opts?: SearchOptions): Promise<Ranked[]>;
  /** In the order of `ids`. Without `includeAll`, only current facts. */
  facts(scope: Scope, ids: string[], opts?: { includeAll?: boolean }): Promise<Fact[]>;
  /** Skips links to facts that are missing or not visible. Returns how many were new. */
  addLinks(scope: Scope, links: NewLink[]): Promise<number>;
  links(scope: Scope, opts?: ExportOptions): Promise<NewLink[]>;
  /** Adding the same batch again returns the messages already stored. */
  addMessages(scope: Scope, messages: NewMessage[], batchKey: string): Promise<Message[]>;
  searchMessages(scope: Scope, query: string, n: number): Promise<Message[]>;
  batch(scope: Scope, key: string): Promise<BatchResult | null>;
  saveBatch(scope: Scope, key: string, result: BatchResult): Promise<void>;
  exportAll(scope: Scope, opts?: ExportOptions): Promise<Fact[]>;
  close(): Promise<void>;
}

import type { Client } from "@modelcontextprotocol/sdk/client/index.js";
import type { Model } from "../model.ts";

/** One private memory: a folder that nothing else uses. A new folder is an empty memory. */
export type Space = {
  dir: string;
  /** Where the system under test finds its LLM. */
  llmUrl: string;
  model: string;
  ollamaUrl: string;
  /** The date and time that the server sees, for replaying past days. Default: now. */
  clock?: string;
  /** Whose account is used. Two people share one database, but nothing else. */
  user?: string;
  /** Extra settings for the system, such as another retrieval setup. */
  env?: Record<string, string>;
};

export type Said = { role: "user" | "assistant"; name?: string; text: string };
/** One past conversation, with the day it took place (2026-01-31). */
export type Talk = { date: string; messages: Said[] };

export type Hit = {
  text: string;
  /** The day it was stored, if the system says so (2026-01-31). */
  on?: string;
};
/** `whole`: all that an agent would see, also what the system adds to its `limit` best results. */
export type SearchOptions = { limit: number; past?: boolean; whole?: boolean };

export type System = {
  id: string;
  version: string;
  /** Starts the MCP server on this memory. Each call is a new process, as in a new chat. */
  open(space: Space, options?: { harness?: boolean }): Promise<Client>;
  /** Stores a conversation in the system's own way. Missing: the system stores nothing. */
  write?(client: Client, talk: Talk, model: Model): Promise<void>;
  /** The most results one search can give. */
  most?: number;
  search?(client: Client, query: string, options: SearchOptions, model: Model): Promise<Hit[]>;
  /** Stores one fact as it is, without a model. True if it was accepted. */
  storeRaw?(client: Client, fact: string, subject?: string): Promise<boolean>;
  /** Tools that read the memory. Hidden from the agent to see what it can do without. */
  reads: string[];
  /** False if the system cannot keep two people apart. */
  accounts: boolean;
  /** Deletes for good what was forgotten, if the system has a separate step for that. */
  purge?(space: Space): Promise<void>;
  /** All that the read tools give back for these questions, forgotten things included if they are not gone. */
  probe?(client: Client, queries: string[]): Promise<string>;
  /** Everything that is stored, one entry for each fact. */
  all?(client: Client): Promise<Hit[]>;
};

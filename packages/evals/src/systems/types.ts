import type { Client } from "@modelcontextprotocol/sdk/client/index.js";
import type { Model } from "../model.ts";

/** One private memory: a folder that nothing else uses. A new folder is an empty memory. */
export type Space = {
  dir: string;
  /** Where the system under test finds its LLM. */
  llmUrl: string;
  model: string;
  ollamaUrl: string;
  /** Extra settings for the system, such as another retrieval setup. */
  env?: Record<string, string>;
};

export type Said = { role: "user" | "assistant"; name?: string; text: string };
/** One past conversation, with the day it took place (2026-01-31). */
export type Talk = { date: string; messages: Said[] };

export type Hit = { text: string };
export type SearchOptions = { limit: number; past?: boolean };

export type System = {
  id: string;
  version: string;
  /** Starts the MCP server on this memory. Each call is a new process, as in a new chat. */
  open(space: Space, options?: { harness?: boolean }): Promise<Client>;
  /** Stores a conversation in the system's own way. Missing: the system stores nothing. */
  write?(client: Client, talk: Talk, model: Model): Promise<void>;
  search?(client: Client, query: string, options: SearchOptions, model: Model): Promise<Hit[]>;
  /** Stores one fact as it is, without a model. True if it was accepted. */
  storeRaw?(client: Client, fact: string, subject?: string): Promise<boolean>;
  /** Everything that is stored, one entry for each fact. */
  all?(client: Client): Promise<Hit[]>;
};

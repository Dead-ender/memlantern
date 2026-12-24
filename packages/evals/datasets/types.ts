export type Split = "dev" | "test";

/** `say` alternates: the person, the assistant, the person, ... */
export type Told = { date: string; say: string[] };

export type RetrievalCase = {
  id: string;
  split: Split;
  category: "direct" | "two-hop" | "correction" | "exact" | "time" | "nothing" | "noise";
  talks: Told[];
  /** Messages of small talk to hide the facts in. */
  noise?: number;
  query: string;
  /** Each must be in the first five results. "a|b" means either. Empty: nothing should be found. */
  expect: string[];
  /** Outdated values. */
  mustNot?: string[];
};

export type AgentTask = {
  id: string;
  split: Split;
  category: "recall" | "correction" | "forget" | "two-hop" | "exact" | "time" | "unknown";
  /** Each chat is a list of messages. The checks look at the last answer of the last chat. */
  chats: string[][];
  expect: { all?: string[]; not?: string[]; unknown?: boolean };
};

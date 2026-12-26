import { existsSync } from "node:fs";
import { join } from "node:path";
import type { Config } from "./config.ts";
import { StoreError } from "./errors.ts";
import { LlmState } from "./llm/state.ts";
import { createStore } from "./store/create.ts";
import type { NewLink } from "./store/types.ts";
import type { Fact } from "./types.ts";

export type Admin = {
  export(opts?: { audit?: boolean }): Promise<{ facts: Fact[]; links: NewLink[] }>;
  /** How many forgotten facts `purge` would delete. */
  forgotten(): Promise<number>;
  purge(): Promise<number>;
  close(): Promise<void>;
};

/** For the user's own commands: needs no model, and never creates a database. */
export async function openAdmin(config: Config): Promise<Admin> {
  if (config.store === "sqlite" && !existsSync(config.db))
    throw new StoreError(`There is no memory yet at ${config.db}`);
  const store = createStore(config);
  await store.open();
  const scope = { owner: config.owner, namespace: config.namespace };
  return {
    export: async (opts) => ({
      facts: await store.exportAll(scope, opts),
      links: await store.links(scope, opts),
    }),
    forgotten: async () =>
      (await store.exportAll(scope, { audit: true })).filter((f) => f.state === "forgotten").length,
    async purge() {
      // The facts first: another program can be using the saved answers.
      const purged = await store.purge(scope);
      // Saved LLM answers can hold the same text, also when no LLM is set for this command.
      if (existsSync(join(config.llmStateDir, "llm.db"))) {
        const state = new LlmState(config.llmStateDir);
        try {
          state.clearCache();
        } finally {
          state.close();
        }
      }
      return purged;
    },
    close: () => store.close(),
  };
}

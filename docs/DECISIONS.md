# Decisions

| Date       | Decision                                                      | Why                                                                                                  |
| ---------- | ------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------- |
| 2026-12-24 | Node 24 instead of Bun                                        | `npx` runs on Node, which cannot load `bun:sqlite`.                                                  |
| 2026-12-24 | `node:sqlite`, with `better-sqlite3` as fallback              | No native SQLite package to build. Final after spike S1.                                             |
| 2026-12-24 | npm workspaces + Vitest                                       | Replaces Bun's workspaces and test runner.                                                           |
| 2026-12-24 | Packages export TypeScript source for now                     | Node 24 runs it directly. Phase 5 adds the build for publishing.                                     |
| 2026-12-24 | All packages are `private: true` until Phase 9                | Prevents publishing by accident.                                                                     |
| 2026-12-24 | `recallkit` is a working name only                            | Taken on npm and used by other LLM memory tools.                                                     |
| 2026-12-24 | `node:sqlite` + `sqlite-vec` confirmed                        | Spike S1 passed, including filtering inside the search.                                              |
| 2026-12-24 | Local `qwen3.5:9b` for LLM work, thinking on for tool use     | 5/5 on tool calls and JSON. With thinking off it claimed to save without saving.                     |
| 2026-12-24 | `docs/` is private unless listed in `.gitignore`              | Planning notes stay out of the repository.                                                           |
| 2026-12-24 | Sliding-window rate limit instead of a token bucket           | A full bucket allows up to twice the limit within one minute.                                        |
| 2026-12-24 | LLM cache, budget and spending in one SQLite file             | Limits hold across restarts and across processes.                                                    |
| 2026-12-24 | Only local models and OpenRouter `:free` ids count as free    | Anything else is refused while `LLM_MAX_USD` is 0.                                                   |
| 2026-12-24 | LLM errors leave out the server's message                     | It can repeat what the user wrote.                                                                   |
| 2026-12-24 | A correction keeps the session of the fact it replaces        | Otherwise a correction made in a session hides the fact everywhere else.                             |
| 2026-12-24 | Forgetting on request also forgets earlier versions           | "Forget where I live" should not leave the old address behind.                                       |
| 2026-12-24 | Purge rewrites the database file and reports if it could not  | SQLite keeps deleted text in the file and its log until then.                                        |
| 2026-12-24 | Subject and fact are checked for credentials together         | "wifi password" and "Tiger@99" are harmless only when apart.                                         |
| 2026-12-24 | The same fact is stored once per scope                        | Agents repeat themselves. Compared by words, ignoring case and spacing.                              |
| 2026-12-24 | Similar facts are shown from a similarity of 0.65             | Eight pairs, two models: corrections 0.66 to 0.91, unrelated 0.35 to 0.70. To be tuned in the evals. |
| 2026-12-24 | Ingest skips only equal words without asking the model        | "Lives in Jaipur" and "lives in Pune" scored 0.91, so a similarity limit would drop corrections.     |
| 2026-12-24 | Ingest compares facts from a similarity of 0.5                | "Moved to Nagpur" and "lives in Mysuru" scored only 0.59.                                            |
| 2026-12-24 | The model answers message by message                          | Asked for one list, the small model skipped whole conversations. It also gives each fact its source. |
| 2026-12-24 | An empty answer to a real conversation is asked for once more | The small model sometimes answers "no facts" by mistake.                                             |
| 2026-12-24 | Forgotten facts are compared with new ones during ingest      | Otherwise the same thing in other words brings them back.                                            |
| 2026-12-24 | An older conversation does not replace a newer fact           | Conversations can be added in any order.                                                             |
| 2026-12-24 | If a comparison cannot be read, both facts are kept           | Nothing the user said is lost.                                                                       |
| 2026-12-24 | Prompts have version numbers, saved with every ingest         | Results can be traced to the prompts that made them.                                                 |

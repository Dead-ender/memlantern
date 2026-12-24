# Decisions

| Date       | Decision                                         | Why                                                                        |
| ---------- | ------------------------------------------------ | -------------------------------------------------------------------------- |
| 2026-12-24 | Node 24 instead of Bun                           | `npx` runs on Node, which cannot load `bun:sqlite`. See `PLAN_CHANGES.md`. |
| 2026-12-24 | `node:sqlite`, with `better-sqlite3` as fallback | No native SQLite package to build. Final after spike S1.                   |
| 2026-12-24 | npm workspaces + Vitest                          | Replaces Bun's workspaces and test runner.                                 |
| 2026-12-24 | Packages export TypeScript source for now        | Node 24 runs it directly. The build for publishing comes later.            |
| 2026-12-24 | All packages are `private: true` until release   | Prevents publishing by accident.                                           |
| 2026-12-24 | `recallkit` is a working name only               | Taken on npm and used by other LLM memory tools.                           |
| 2026-12-24 | `node:sqlite` + `sqlite-vec` confirmed           | Spike S1 passed, including filtering inside the search.                    |

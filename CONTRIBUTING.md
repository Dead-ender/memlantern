# Contributing

Bug reports, ideas and pull requests are welcome. For anything larger than a small fix, please open an issue first, so that
we can agree on the direction before you spend time on it.

## Set up

You need [Node 24](https://nodejs.org) or newer. No keys and no language model are needed for the tests.

```bash
git clone https://github.com/Dead-ender/memlantern.git
cd memlantern
npm install
npm test
```

| Command             | What it does                                                    |
| ------------------- | --------------------------------------------------------------- |
| `npm test`          | Runs all tests                                                  |
| `npm run typecheck` | Checks the types                                                |
| `npm run lint`      | Checks style and common mistakes. `npm run format` repairs most |
| `npm run build`     | Builds the server: `node packages/server/dist/cli.js`           |

While you try things out, keep your own memory safe by using another file: `MEMLANTERN_DB=/tmp/test.db`.

## Where things are

| Folder            | What is in it                                                        |
| ----------------- | -------------------------------------------------------------------- |
| `packages/core`   | The memory itself: storing, searching, learning and refusing secrets |
| `packages/server` | The MCP server and the command line. This is what npm installs       |
| `packages/evals`  | The benchmark, with the adapters for the other memories              |
| `docs`            | [Design decisions](docs/DECISIONS.md), rules and results             |

## Pull requests

- Keep each one to a single topic.
- Add a test that fails without your change.
- SQLite and Postgres must behave the same. Tests for both are in `packages/core/test/store/contract.ts`.
- Titles follow [Conventional Commits](https://www.conventionalcommits.org), such as `fix(core): ...` or `docs: ...`.
- Use invented people and facts in tests and examples, never real ones.
- A new dependency needs an open-source licence and a line in [PROVENANCE.md](docs/PROVENANCE.md).
- A change that should improve the benchmark follows [its rules](docs/EVAL_PROTOCOL.md). Report results that got worse, too.

Contributions are published under the [MIT licence](LICENSE).

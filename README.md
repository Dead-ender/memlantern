<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset=".github/assets/banner-dark.svg">
    <img alt="Memlantern. Long-term memory for AI agents. Tell it once. It still knows in the next chat." src=".github/assets/banner-light.svg" width="100%">
  </picture>
</p>

<p align="center">
  <a href="https://www.npmjs.com/package/memlantern"><img alt="npm version" src="https://img.shields.io/npm/v/memlantern?labelColor=0d3b3a&color=b97a00"></a>
  <a href="https://github.com/Dead-ender/memlantern/actions/workflows/ci.yml"><img alt="Tests" src="https://img.shields.io/github/actions/workflow/status/Dead-ender/memlantern/ci.yml?branch=main&label=tests&labelColor=0d3b3a"></a>
  <a href="https://nodejs.org"><img alt="Node version" src="https://img.shields.io/node/v/memlantern?labelColor=0d3b3a&color=b97a00"></a>
  <a href="LICENSE"><img alt="MIT licence" src="https://img.shields.io/npm/l/memlantern?labelColor=0d3b3a&color=b97a00"></a>
  <a href="https://glama.ai/mcp/servers/Dead-ender/memlantern"><img alt="Memlantern MCP server on Glama" src="https://glama.ai/mcp/servers/Dead-ender/memlantern/badges/score.svg"></a>
</p>

<p align="center">
  <a href="#install">Install</a> ·
  <a href="#results">Results</a> ·
  <a href="#tools">Tools</a> ·
  <a href="#how-it-works">How it works</a> ·
  <a href="#limitations">Limitations</a> ·
  <a href="#documentation">Documentation</a>
</p>

Memlantern is an [MCP](https://modelcontextprotocol.io) server that gives AI agents a long-term memory. Tell your assistant
something once. It still knows it in the next chat, notices when it changes, and forgets it when you ask.

- **Private by default.** Everything is one SQLite file on your computer. No account and no key.
- **Finds what you mean.** Searches by meaning and by words, then a small local model takes a second look.
- **Knows what changed.** A new fact replaces the old one, and the old one stays as history.
- **Really forgets.** Forgotten facts are hidden at once, and one command deletes them from the file.
- **Quick.** A search takes about 0.3 seconds with 10,000 facts, [measured on a laptop](docs/RESULTS.md#3-speed-of-memlantern).
- **Measured in public.** The benchmark is in this repository, including where Memlantern loses.

![Three separate chats: the person says they live in Jaipur and are allergic to peanuts, then that they moved to Pune. The third chat answers with Pune and suggests a snack without peanuts.](docs/demo.gif)

_A recorded run with a small local model (Qwen 3.5 9B). Waiting times are shortened. Each chat starts empty: only the
memory carries over._

## Install

You need [Node 24](https://nodejs.org) or newer.

**Claude Code**

```bash
claude mcp add --scope user memlantern -- npx -y memlantern
```

**Claude Desktop, Cursor and other clients** that use an `mcpServers` list:

```json
{
  "mcpServers": {
    "memlantern": {
      "command": "npx",
      "args": ["-y", "memlantern"]
    }
  }
}
```

In Claude Desktop you find the file under Settings, Developer, Edit Config. Restart the app after the change.

Then tell your agent something about yourself, start a new chat, and ask about it.

> [!NOTE]
> The first start downloads two small search models (about 60 MB together) from Hugging Face. If your app cannot find `npx`
> or `node`, see [this tip](packages/server/README.md#if-npx-is-not-found).

Postgres, HTTP and [all settings](packages/server/README.md#settings) are described in the
[server's README](packages/server/README.md).

## Results

Tests passed, against two other open-source memories. All ran on one laptop with the same small local model (Qwen 3.5 9B).

<picture>
  <source media="(prefers-color-scheme: dark)" srcset=".github/assets/results-dark.svg">
  <img alt="Bar chart of tests passed. The same numbers are in the table below." src=".github/assets/results-light.svg" width="100%">
</picture>

<details>
<summary>The same numbers as a table</summary>

|                                          | Official memory server | Mem0    | Memlantern |
| ---------------------------------------- | ---------------------- | ------- | ---------- |
| Agent tasks across chats (24 cases)      | 31%                    | 71%     | **93%**    |
| Tricky cases (15 cases)                  | 22%                    | **82%** | 76%        |
| Search (32 cases)                        | 56%                    | **78%** | 75%        |
| Questions about long conversations (174) | not run                | 60%     | 61%        |

</details>

Memlantern is clearly ahead when an agent works across chats. Mem0 is a little ahead in tricky cases and search, and long
conversations are a tie. The first three tests measured an earlier version of Memlantern.

These are our own runs with small samples, so read them as a careful self-test, not as an independent review.
[All results](docs/RESULTS.md) include speed, safety and the mistakes we made, and [the rules](docs/EVAL_PROTOCOL.md) say how
each test works.

## Tools

| Tool             | What the agent does with it                                                                 |
| ---------------- | ------------------------------------------------------------------------------------------- |
| `remember`       | Stores a fact, or corrects an older one, which is kept as history                           |
| `recall`         | Searches by meaning and by words, and shows the words that a fact was learned from          |
| `forget`         | Forgets a fact, or a part of it, so that it does not come back                              |
| `ingest`         | Learns the lasting facts of a whole conversation. The only tool that needs a language model |
| `search_history` | Finds the exact words of conversations that were added with `ingest`                        |
| `export`         | Returns everything that is stored                                                           |

You can also look at the tools on [Glama](https://glama.ai/mcp/servers/Dead-ender/memlantern) before you install anything.

[![M8ven Score](https://m8ven.ai/badge/mcp/dead-ender-memlantern-dkc63m?v=2b23d920ebe1a2286b83defaa5009c9c)](https://m8ven.ai/mcp/dead-ender-memlantern-dkc63m?s=readme)

## How it works

```mermaid
flowchart TB
  agent["Your agent<br/>(Claude, Cursor, ...)"] -- "MCP: stdio or HTTP" --> server["Server: 6 tools"]
  server --> engine["Engine"]
  engine --> guard["Refuses passwords and keys"]
  engine --> learn["Learns facts from conversations<br/>(needs a language model)"]
  engine --> search["Search: meaning + words + linked facts,<br/>then a second look by a small local model"]
  guard --> store
  learn --> store
  search --> store[("SQLite file<br/>or Postgres")]
```

- **Corrections keep the history.** A new fact replaces the old one in one step, so "Where did I live before?" still
  has an answer.
- **Forgotten means hidden at once, and deleted when you say so.** `forget` takes a fact away from every agent. The
  `purge` command, which only you can run, deletes it from the file.
- **Dates are calculated, not guessed.** "Last week" in an old message comes with the real dates.

## Limitations

- It depends on the agent. A small model does not always store what you say in passing, and sometimes replaces a fact that is
  still true.
- Questions that need several details from different conversations often get only some of them.
- Refusing passwords and keys is a safety net, not a guarantee: 31 of 40 were caught in the test.
- Words such as "last week" are turned into dates in English only.
- Used and measured on one Mac with Apple silicon. On Linux only the automatic tests have run. Windows and Intel Macs are
  untested.
- `ingest` needs a language model. With a hosted one, the conversation is sent there.

## Documentation

| Document                                  | What is in it                                  |
| ----------------------------------------- | ---------------------------------------------- |
| [Server guide](packages/server/README.md) | Settings, commands, Postgres, HTTP and tracing |
| [Results](docs/RESULTS.md)                | Every number, with its limits                  |
| [Benchmark rules](docs/EVAL_PROTOCOL.md)  | How the tests work and how they are graded     |
| [Design decisions](docs/DECISIONS.md)     | Why it is built this way                       |
| [Provenance](docs/PROVENANCE.md)          | Everything used from others, with its licence  |
| [Changelog](CHANGELOG.md)                 | What changed in each version                   |

## Contributing

Bug reports, ideas and pull requests are welcome. [CONTRIBUTING.md](CONTRIBUTING.md) explains the setup, which needs no keys
and no language model. Please report security problems [privately](SECURITY.md).

## Licence

[MIT](LICENSE)

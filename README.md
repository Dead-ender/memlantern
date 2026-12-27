# Memlantern

**Long-term memory for AI agents, as an MCP server, with a public benchmark that also shows where it loses.**

[![Memlantern MCP server](https://glama.ai/mcp/servers/Dead-ender/memlantern/badges/score.svg)](https://glama.ai/mcp/servers/Dead-ender/memlantern)
[![Indexed on TensorBlock MCP Index](https://mcp-index.tensorblock.co/v1/servers/github-dead-ender-memlantern-f4725257/badge.svg)](https://www.tensorblock.co/mcp/servers/github-dead-ender-memlantern-f4725257)


Tell your assistant something once. It still knows it in the next chat, notices when it changes, and forgets it when
you ask. Everything stays in one file on your computer.

![Three separate chats: the person says they live in Jaipur and are allergic to peanuts, then that they moved to Pune. The third chat answers with Pune and suggests a snack without peanuts.](docs/demo.gif)

_A recorded run with a small local model (Qwen 3.5 9B). Waiting times are shortened. Each chat starts empty: only the
memory carries over._

## Results

Our own runs on one laptop with a small local model (Qwen 3.5 9B), against two other open-source memories:

|                                          | Official memory server | Mem0    | Memlantern |
| ---------------------------------------- | ---------------------- | ------- | ---------- |
| Agent tasks across chats (24 cases)      | 31%                    | 71%     | **93%**    |
| Tricky cases (15 cases)                  | 22%                    | **82%** | 76%        |
| Questions about long conversations (174) | not run                | 60%     | 61%        |

The first two rows measured an earlier version. We built Memlantern and the benchmark, so read this as a careful self-test.
[All results](docs/RESULTS.md), with the parts where it loses, its speed and the mistakes we made.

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
If it cannot find `npx` or `node`, see [this tip](packages/server/README.md#if-npx-is-not-found).

Storing and searching need no account and no key. The first start downloads two small search models (about 60 MB
together) from Hugging Face. [All settings](packages/server/README.md#settings), Postgres and HTTP are described in the
[server's README](packages/server/README.md).

You can also look at the tools and their quality score on [Glama](https://glama.ai/mcp/servers/Dead-ender/memlantern)
before you install anything.

## Tools

| Tool             | What the agent does with it                                                                 |
| ---------------- | ------------------------------------------------------------------------------------------- |
| `remember`       | Stores a fact, or corrects an older one, which is kept as history                           |
| `recall`         | Searches by meaning and by words, and shows the words that a fact was learned from          |
| `forget`         | Forgets a fact, or a part of it, so that it does not come back                              |
| `ingest`         | Learns the lasting facts of a whole conversation. The only tool that needs a language model |
| `search_history` | Finds the exact words of conversations that were added with `ingest`                        |
| `export`         | Returns everything that is stored                                                           |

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

## Development

```bash
git clone https://github.com/Dead-ender/memlantern.git
cd memlantern
npm install
npm test && npm run typecheck && npm run lint
npm run build
```

`npm run build` makes your own copy of the server: `node packages/server/dist/cli.js`.

The benchmark's rules are in [EVAL_PROTOCOL.md](docs/EVAL_PROTOCOL.md), all numbers in [RESULTS.md](docs/RESULTS.md), the
reasons behind the design in [DECISIONS.md](docs/DECISIONS.md), and everything used from others in
[PROVENANCE.md](docs/PROVENANCE.md).

## Licence

[MIT](LICENSE)

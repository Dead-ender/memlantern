# memlantern

Long-term memory for AI agents, as an MCP server. Your agent can remember facts, find them by meaning, correct
them and forget them. Everything stays in one file on your computer.

[How it compares with other memories, and where it loses](https://github.com/Dead-ender/memlantern#readme)

## Connect a client

You need Node 24 or newer.

**Claude Code**

```bash
claude mcp add --scope user memlantern -- npx -y memlantern
```

**Claude Desktop:** Settings, Developer, Edit Config. Add this and restart the app:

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

### If `npx` is not found

Some apps do not know where Node is installed. `which npx` in a terminal prints the place, for example
`/Users/you/.local/node/bin/npx`. Put it in the configuration twice: as the command, and its folder in `PATH`.

```json
{
  "mcpServers": {
    "memlantern": {
      "command": "/Users/you/.local/node/bin/npx",
      "args": ["-y", "memlantern"],
      "env": { "PATH": "/Users/you/.local/node/bin:/usr/bin:/bin" }
    }
  }
}
```

### First start

The first time, two small search models (about 60 MB together) are downloaded from Hugging Face. After that, nothing
leaves your computer unless you choose a hosted model.

## Tools

| Tool             | What it does                                                                                                                                        |
| ---------------- | --------------------------------------------------------------------------------------------------------------------------------------------------- |
| `remember`       | Stores a fact, or corrects one with `replaces`                                                                                                      |
| `recall`         | Finds facts by meaning and by words, with the sentence they were learned from, and what else was said about it in conversations added with `ingest` |
| `forget`         | Forgets a fact, or only a part of it, so that it never comes back                                                                                   |
| `ingest`         | Learns the lasting facts of a whole conversation. Needs an LLM, see below                                                                           |
| `search_history` | Finds messages of conversations that were added with `ingest`                                                                                       |
| `export`         | Returns all current and replaced facts. Also the resource `memlantern://export`                                                                     |

Text that looks like a password or key is refused. This is a safety net, not a guarantee.

## Commands for you

```bash
npx memlantern export --all   # everything, also forgotten facts
npx memlantern purge          # delete forgotten facts for good
```

Until you purge, forgotten facts are hidden but still in the file. Use the same settings (`--db`, `--namespace`,
`LLM_STATE_DIR`) as your client.

Forgetting a fact also hides the messages it was learned from. Other messages that say the same, or share a
word only with that fact, are no longer quoted by `recall`, but `search_history` still finds them, and `purge` does not delete them.

## Settings

Set these as environment variables, in the `env` part of the client's configuration. Run with `--help` for the
options that exist as flags too.

| Variable                 | Default                   | Meaning                                                                                                             |
| ------------------------ | ------------------------- | ------------------------------------------------------------------------------------------------------------------- |
| `MEMLANTERN_DB`          | `~/.memlantern/memory.db` | Database file                                                                                                       |
| `MEMLANTERN_STORE`       | `sqlite`                  | `sqlite` or `postgres`                                                                                              |
| `MEMLANTERN_PG_URL`      | none                      | For `postgres`: `postgres://user:password@host/database`                                                            |
| `MEMLANTERN_NAMESPACE`   | `default`                 | Keeps separate memories apart, for example per project                                                              |
| `MEMLANTERN_EMBED`       | `local`                   | Search model: `local`, `ollama` or `openai`                                                                         |
| `MEMLANTERN_RERANK`      | `cross-encoder`           | Second look at the best results: a small local model (23 MB, downloaded once), `llm`, or `none` for faster searches |
| `LLM_BASE_URL`           | OpenRouter                | For `ingest`: any OpenAI-style server                                                                               |
| `LLM_MODELS`             | none                      | For `ingest`: model names, tried in order                                                                           |
| `LLM_MAX_USD`            | `0`                       | Calls that would cost more than this in total are refused                                                           |
| `MEMLANTERN_HTTP_TOKENS` | none                      | For `--http`: `owner=token,owner2=token2`                                                                           |

`ingest` with a local Ollama model, for example: `LLM_BASE_URL=http://localhost:11434/v1` and
`LLM_MODELS=qwen3.5-16k`. All settings are in
[`.env.example`](https://github.com/Dead-ender/memlantern/blob/main/.env.example).

## Postgres

Without any setup, the memory is one SQLite file. If you already run a Postgres server, the memory can live there
instead. The server needs the [pgvector](https://github.com/pgvector/pgvector) extension.

```bash
MEMLANTERN_STORE=postgres MEMLANTERN_PG_URL=postgres://user:password@localhost/mydb npx memlantern
```

- All tables are in a schema named `memlantern`. Nothing else in the database is touched.
- The first start makes the tables. If your user may not add extensions, an administrator has to run
  `create extension vector` once.
- `purge` deletes the rows and rewrites the tables, for which it locks them for a moment. Backups and the log that the server
  keeps for itself can still hold the old text for a while.
- There is no command yet that moves a memory from SQLite to Postgres.

## Finding slow steps

Set `OTEL_EXPORTER_OTLP_ENDPOINT` (for example `http://localhost:4318`) to send traces to any OpenTelemetry collector. They hold
the names of the steps, how long each took and a few counts, never what you wrote. Without this setting nothing is sent.

## HTTP

```bash
npx memlantern --http --port 7337
```

This serves `http://127.0.0.1:7337/mcp` for programs on this computer. To listen elsewhere, use `--host` and set
`MEMLANTERN_HTTP_TOKENS`. Each token belongs to one owner, and owners never see each other's facts. Put a proxy with
HTTPS in front, because the tokens are otherwise sent unencrypted.

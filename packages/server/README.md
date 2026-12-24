# recallkit

Long-term memory for AI agents, as an MCP server. Your agent can remember facts, find them by meaning, correct
them and forget them. Everything stays in one file on your computer.

`recallkit` is a working name. The package is not published yet, so for now you run your own build.

## Build

You need Node 24 or newer.

```bash
npm install
npm run build
```

## Connect a client

**Claude Code**

```bash
claude mcp add recallkit -- node /absolute/path/to/Recall_kit/packages/server/dist/cli.js
```

**Claude Desktop:** Settings, Developer, Edit Config. Add this and restart the app:

```json
{
  "mcpServers": {
    "recallkit": {
      "command": "node",
      "args": ["/absolute/path/to/Recall_kit/packages/server/dist/cli.js"]
    }
  }
}
```

If Claude Desktop cannot find `node`, use its full path, which `which node` prints.

The first time, a small search model (about 35 MB) is downloaded from Hugging Face. After that, nothing leaves
your computer unless you choose a hosted model.

## Tools

| Tool             | What it does                                                                   |
| ---------------- | ------------------------------------------------------------------------------ |
| `remember`       | Stores a fact, or corrects one with `replaces`                                 |
| `recall`         | Finds facts by meaning and by words, with the sentence they were learned from  |
| `forget`         | Forgets a fact, so that it never comes back                                    |
| `ingest`         | Learns the lasting facts of a whole conversation. Needs an LLM, see below      |
| `search_history` | Finds messages of conversations that were added with `ingest`                  |
| `export`         | Returns all current and replaced facts. Also the resource `recallkit://export` |

Text that looks like a password or key is refused. This is a safety net, not a guarantee.

## Commands for you

```bash
node packages/server/dist/cli.js export --all   # everything, also forgotten facts
node packages/server/dist/cli.js purge          # delete forgotten facts for good
```

Until you purge, forgotten facts are hidden but still in the file. Use the same settings (`--db`, `--namespace`,
`LLM_STATE_DIR`) as your client.

## Settings

Set these as environment variables, in the `env` part of the client's configuration. Run with `--help` for the
options that exist as flags too.

| Variable                | Default                  | Meaning                                                   |
| ----------------------- | ------------------------ | --------------------------------------------------------- |
| `RECALLKIT_DB`          | `~/.recallkit/memory.db` | Database file                                             |
| `RECALLKIT_NAMESPACE`   | `default`                | Keeps separate memories apart, for example per project    |
| `RECALLKIT_EMBED`       | `local`                  | Search model: `local`, `ollama` or `openai`               |
| `RECALLKIT_RERANK`      | `none`                   | Better order of results: `cross-encoder` (local) or `llm` |
| `LLM_BASE_URL`          | OpenRouter               | For `ingest`: any OpenAI-style server                     |
| `LLM_MODELS`            | none                     | For `ingest`: model names, tried in order                 |
| `LLM_MAX_USD`           | `0`                      | Calls that would cost more than this in total are refused |
| `RECALLKIT_HTTP_TOKENS` | none                     | For `--http`: `owner=token,owner2=token2`                 |

`ingest` with a local Ollama model, for example: `LLM_BASE_URL=http://localhost:11434/v1` and
`LLM_MODELS=qwen3.5-16k`. All settings are in `.env.example`.

## HTTP

```bash
node packages/server/dist/cli.js --http --port 7337
```

This serves `http://127.0.0.1:7337/mcp` for programs on this computer. To listen elsewhere, use `--host` and set
`RECALLKIT_HTTP_TOKENS`. Each token belongs to one owner, and owners never see each other's facts. Put a proxy with
HTTPS in front, because the tokens are otherwise sent unencrypted.

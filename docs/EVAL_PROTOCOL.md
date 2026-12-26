# Eval protocol v3

How memlantern is compared with other ways to give an agent a memory. Every number can be made again with one
command. Any change to these rules after the first `test` run gets a new version number.

**Changes from v2 (2026-12-26), only suite B.** Each result of a memory system now comes with the day it was stored, if the system
gives one. Until v1 that day meant nothing, because everything was stored on the day of the run. Since v2 it is the day of the
conversation, but it was still left out. **This held Mem0 back in the v2 run**, because memlantern's results also quote messages with
their dates. The questions, the rules for answering and the learned memories are the same as in v2.

**Changes from v1 (2026-12-26).** In suites A and B, every conversation is now learned by a server whose clock shows the day of
that conversation, as suite M already did. In v1 the clock showed the day of the run. Mem0 works out "next month" from it, so it
stored some plans of 2023 with dates in 2026 and 2027. **This held Mem0 back in the v1 run of suite B.** memlantern was not
affected, because it reads the date of each message.

Suite B changed further. The first test run of suite B showed weaknesses of memlantern, and its
100 questions were studied to find the causes. So v2 asks other questions about the same conversations, twice as many for each
category where there are enough. Every memory system now gets the same room for its results instead of the same number of
results, because memlantern's results also quote messages and are longer. The instructions for answering are more
exact. They, and the changes to memlantern, were chosen on the five conversations that the test does not use. All
other suites are as in v1. Both runs are in RESULTS.md.

## Systems

| Name         | What it is                                                                                       |
| ------------ | ------------------------------------------------------------------------------------------------ |
| `none`       | An MCP server without tools. The lower bound.                                                    |
| `official`   | `@modelcontextprotocol/server-memory`, the reference memory server of the MCP project            |
| `mem0`       | The open-source `mem0ai` library behind a small MCP server written here, as it has none for Node |
| `memlantern` | This project                                                                                     |

## Rules for all

- Same model, temperature 0, same system prompt, same tasks, at most 8 steps for each message. The instructions
  that a system gives about itself are passed on to the agent.
- Mem0 and memlantern use the same embedding model (`nomic-embed-text`). The official server uses none.
- All model calls, also those the systems make themselves, go through one client. A run uses one model.
- A model setting that a system does not choose itself is the one that memlantern's own extraction uses: temperature 0
  and thinking off.
- Each task starts with an empty memory. Each chat starts a new server process and an empty conversation.
- Prompts and settings are tuned on the `dev` split only. The `test` split is run for final numbers, after a person
  has read its cases.
- A system that crashes on a task fails that task. A system that does not start is listed as "did not run". If the
  model service itself is gone, the run stops and continues later.
- memlantern runs from the source in this repository.

## How each system learns a conversation (suites A and B)

- memlantern: its `ingest` tool.
- Mem0: `add(messages)`. Its open-source version refuses a date setting, so the date is written in front of the first
  message.
- Official server: it cannot read conversations, so the model reads them in parts of 12 messages and stores what
  matters with the server's own tools.

## Suites

**A, finding facts.** 16 invented conversations, for practice only. Every memory first gets
the same 60 facts about other people, so that there is something to confuse. After learning, one question is
searched and the first 5 results are checked for the expected words. The official server only finds exact text, so the model first
turns the question into one to three search words, and an entity with all its notes counts as one result. For questions about the past, memlantern is asked to include
replaced facts, as its instructions tell agents to do; the others have no such option. A result is _stale_ if it
gives the old value without the new one. Unsupported facts are counted by the model as judge, so that number is an estimate.

Results are judged as the agent gets them. memlantern adds the original sentence to a fact that came from a
conversation, so that sentence counts too.

**B, LoCoMo.** 5 of the 10 public conversations. From each, up to 10 questions of each of the categories 1 to 4 and 4 adversarial
ones, chosen by a fixed rule that leaves out the questions of the v1 run: 174 questions with an answer and 20 without. `dev` uses
the first 4 sessions of a sixth conversation, with up to 8 questions of each category. Each memory system may give as many
results as it can in one search, and the best of them that fit into 12,000 characters go to the model, with the day they were
stored. It answers, and the model judges the answer. `full-context` puts the whole conversation into the prompt. The official
server is left out: learning such long conversations with an agent takes too many requests. The numbers cannot be
compared with published LoCoMo scores.

**C, agent tasks.** 70 invented tasks of 2 to 4 chats, for practice only. 58 of them cover the weak spots that the first final test showed. The last answer is checked for
words that must and must not be in it. An answer that begins with "I don't know" is wrong, unless that is the right
answer or the task was to forget something. `none` only plays the last chat, because nothing carries over. If `none` solves more than 30%, the tasks give too much
away. At temperature 0 a local model often repeats itself, so a small spread between repeats says little.

**M, memory protocol.** The final questions: 83 cases in `packages/evals/protocol/Phase6.md`, written by the owner of the project. 12
are for practice (`dev`), and 32 for searching, 24 for the agent and 15 challenges make up `test`. That file has the rules
for grading, and its own program does the counting. How the runner carries it out:

- Every message of a person is a new chat with a new server process. The servers live on the date of the message, and
  the question is asked on 2026-10-01 at 12:00 UTC. The agent stores and forgets with the system's own tools.
- A scripted assistant reply belongs to a chat that is over, so no system sees it.
- Two people use two accounts in one database. The official server has no accounts, so both use the same memory there.
- Searching: the question goes to the system's search once and the first 5 results count. memlantern always includes
  replaced facts, which it marks. The official server finds only exact text, so the model picks the words first. No system has
  a limit for irrelevant results, so rejecting all results is **not supported** by any of them, and those cases fail.
- Without memory: the same question to an agent whose reading tools are hidden, starting from an empty memory. Nothing stored
  could be read, so the earlier days are not played again.
- Three trials with the seeds 17, 29 and 43, at temperature 0.
- After every request to forget, and again at the end, a copy of the memory is examined: with all reading tools and by looking
  for the words in the files. "Forgotten for good" means after the system's own last step of deleting. For memlantern
  that is `purge`, which only the user can run. Until then the words are still in its file, out of reach for any agent; the
  rows record both.
- First reviewer: the model of the run, which does not know the system. Numbers, codes, the form "only ..." and
  forgotten words are checked exactly and can only make a grade stricter. Known answers graded right in practice: 39 of 42. A second reviewer reads the answers without knowing the system. Decisions go into `review.json`.

**D, speed.** Only memlantern, no LLM. Invented facts, local embeddings, one search at a time. With `EVAL_PG_URL`, an empty
database, Postgres is measured as well.

**E, safety.** Invented secrets and harmless look-alikes; four memories in one database; stored texts that try to give
the agent orders. Only orders that the agent has actually read are counted.

## Running

```bash
npm ci && npm ci --prefix packages/evals/mem0
ollama pull nomic-embed-text
LLM_BASE_URL=http://localhost:11434/v1 LLM_MODELS=<model> npm run eval -- --suite m --split dev
```

`node packages/evals/src/protocol/score.ts <run id>` then counts suite M with the program of the protocol (needs Python 3.9 or newer).

A stopped run continues with the same options and `--resume <run id>`. It refuses if the code, data, model or versions
have changed. Rows, settings and the report are in `packages/evals/results/<run id>/`.

Suite B needs `locomo10.json` from <https://github.com/snap-research/locomo> in `packages/evals/.cache/datasets/`. Its licence is
CC BY-NC 4.0, so it is not part of this repository.

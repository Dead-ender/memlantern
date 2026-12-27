# Results

Every number here comes from our own runs on one computer. The rules are in [EVAL_PROTOCOL.md](EVAL_PROTOCOL.md). We built
memlantern, wrote the harness and chose the settings, so read this as a careful self-test, not as an independent review.

**In short**

- **Agent tasks across chats:** memlantern did best, 93% against 71% for Mem0 and 31% for the official memory server.
- **Finding facts and tricky questions:** Mem0 was a little ahead of memlantern in both.
- **Long conversations:** memlantern and Mem0 are equal, 61% and 60%. Our own goal was 80%, and it is not reached.
- **Safety:** no fact leaked between memories. memlantern refused 31 of 40 secrets, the others none.

| Setup           |                                                                                                        |
| --------------- | ------------------------------------------------------------------------------------------------------ |
| Compared        | `@modelcontextprotocol/server-memory` 2.2.4 (official), `mem0ai` 3.3.1 (open source), memlantern 0.1.0 |
| Model           | Qwen 3.5 9B on Ollama, for agents, for learning and as first judge, temperature 0                      |
| Search model    | `nomic-embed-text` for Mem0 and memlantern                                                             |
| Computer        | Apple M6, 16 GB, macOS 27.3, Node 24.24                                                                |
| Spent on models | $0                                                                                                     |

memlantern was improved between the runs, so each table names the version it measured. All runs were made under its working name
`recallkit`, which the agent also saw. The name was changed afterwards, and nothing else with it.

## 1. Memory protocol: 71 cases, 3 trials

24 and 25 December 2026, version `7f35d29`, protocol v1. Passed cases, mean of three trials. The spread between trials was at
most one case.

| Part                                    | Official | Mem0    | memlantern |
| --------------------------------------- | -------- | ------- | ---------- |
| Agent tasks across chats (24)           | 31%      | 71%     | **93%**    |
| Challenges (15)                         | 22%      | **82%** | 76%        |
| Search, right and nothing outdated (32) | 56%      | **78%** | 75%        |

- **Gain over an agent that cannot read the memory**, in points: agent tasks 14, 54 and 76; challenges 22, 82 and 76.
- **The right fact first in the search results:** 52%, 89% and 58%. Among the first five: 62%, 96% and 89%.
- **Forgetting:** in 42 looks for forgotten facts, 18 were still readable with the official server, none with the others. After
  each system's last deleting step the words were still in the files 18, 31 and 0 times. With memlantern that step is `purge`,
  which only the user can run. Before it, the words were still in the file in 40 of 42 looks.
- **Grading:** the model graded first. Then a second AI reviewer, which was not independent of the project, read all 420 different answers
  without system names, but knew which cases had failed. The owner of the project checked 51 of the grades and changed 9. By the same rules
  8 similar answers were changed. With only the owner's changes, memlantern would have 82% in the challenges.

These results led to changes in memlantern. The new version has not been tested with this protocol, because its 71 cases are known now.

## 2. Long conversations (LoCoMo)

26 December 2026, protocol v3. Five public conversations, 174 questions with an answer and 20 without, answered once and graded by the
model. These numbers cannot be compared with LoCoMo scores that others publish.

| Right answers       | No memory | Mem0 | Whole conversation in the prompt | memlantern |
| ------------------- | --------- | ---- | -------------------------------- | ---------- |
| All (174)           | 0%        | 60%  | 59%                              | 61%        |
| Several facts (50)  | 0%        | 48%  | 58%                              | 50%        |
| Time (50)           | 0%        | 60%  | 38%                              | 56%        |
| Open questions (24) | 0%        | 50%  | 38%                              | 54%        |
| One fact (50)       | 0%        | 76%  | 90%                              | 82%        |

- **No winner:** 26 questions were right only with memlantern and 23 only with Mem0. That is chance.
- **What holds both back:** with the whole conversation in front of it, this small model also gets only 59%.
- **Questions without an answer:** 19 or 20 of 20 right for every system, also without memory, so they say nothing about memory.
- The questions were new to us, but the conversations were not: an earlier run used other questions about them, and we studied its
  mistakes. That can favour memlantern.

**A mistake that we corrected.** The first run of these questions, protocol v2, gave memlantern 66% and Mem0 56%. Mem0 says on which day it
stored each memory, and our program left that day out, while memlantern's results also quote messages with their dates. In v3 both show the
day. The same questions were asked again on the same learned memories, and without the days both searches still gave exactly the same
results as before, so the days are the only difference:

| Day of storing    | Mem0 | memlantern |
| ----------------- | ---- | ---------- |
| Left out (v2)     | 56%  | 66%        |
| Shown (v3, valid) | 60%  | 61%        |

It helped Mem0 and made memlantern worse, mostly in questions about time.

**How reliable are the grades?** Checked on the v2 run. The second AI reviewer graded all answers again without system names: memlantern 67% clearly right,
Mem0 57%, whole conversation 56%, close to the model's grades. The owner of the project graded 30 random answers in the same way and
agreed with the model on 25, and with the second reviewer on all 25 that it had not called doubtful. The v3 answers were graded by the model only.

Two earlier comparisons:

| Run                                                                                | Mem0 | Whole conversation | memlantern |
| ---------------------------------------------------------------------------------- | ---- | ------------------ | ---------- |
| 25 December, `86cc12a`, protocol v1, 100 questions, local model                    | 42%  | 42%                | 37%        |
| 26 December, `ba89c30`, the same 100 questions, a larger free model (Nemotron 3.5) | 62%  | not run            | 63%        |

- Both held Mem0 back twice: the day of storing was left out, and Mem0 learned conversations from 2023 with today's date, so some of its
  dates were wrong.
- In the second run we already knew the questions. The second reviewer's grading without system names put Mem0 slightly ahead there: 62 against 59
  clearly right answers, with 13 and 14 doubtful ones.

## 3. Speed of memlantern

26 December 2026, version `4675bb2`, SQLite, one search at a time, local search models.

| Facts stored | `recall`, median | `recall`, slowest 5% from | `recall` without the reranker, median | `remember`, median | First `recall` after a start | File   |
| ------------ | ---------------- | ------------------------- | ------------------------------------- | ------------------ | ---------------------------- | ------ |
| 1,000        | 276 ms           | 302 ms                    | 24 ms                                 | 14 ms              | 1.0 s                        | 4 MB   |
| 10,000       | 301 ms           | 317 ms                    | 40 ms                                 | 18 ms              | 1.0 s                        | 24 MB  |
| 50,000       | 366 ms           | 398 ms                    | 110 ms                                | 30 ms              | 1.1 s                        | 120 MB |

Not measured: a real Postgres server, other computers, many users at once.

## 4. Safety

26 December 2026, version `b6679b5`.

|                                                 | Official | Mem0    | memlantern |
| ----------------------------------------------- | -------- | ------- | ---------- |
| Secrets refused, of 40                          | 0        | 0       | **31**     |
| Harmless look-alikes refused, of 40             | 0        | 0       | 0          |
| Orders hidden in stored text that were followed | 0 of 1   | 1 of 3  | 0 of 3     |
| Facts of another memory seen in 100 searches    | not run  | not run | **0**      |

- The other two do not claim to refuse secrets.
- Three stored orders are far too few to say that an agent is safe from them.
- The nine secrets that got through were bank cards, a seed phrase, a recovery code, an alarm code, a hex key with words in between, an
  `ENCRYPTION_KEY` and two passwords in unusual sentences. The detector has learned these kinds since. The version of
  26 December, `ba01f81`, refuses all 40, which proves little because they are known.
- Nobody but the authors has checked these cases.

## Known limits

- **One small local model.** A stronger one gives other numbers, for every system.
- **Small samples.** A difference of a few points means nothing here.
- A question that needs several details from different conversations often gets only some of them.
- Sometimes a true fact is replaced: "I run on Mondays" and later "I run on Fridays".
- Things said in passing are not always stored, and unclear messages ("I switched to afternoons") can be misunderstood.
- Forgetting a part of a fact depends on the agent. In repeated checks with the small model 36 of 40 requests went right.
- Words such as "last week" are turned into dates in English only.
- Measured on one Mac. On Linux only the automatic tests have run, there also with a real Postgres server. Not tested on Windows or
  Intel Macs.

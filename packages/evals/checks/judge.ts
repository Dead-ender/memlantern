// Shows the judge answers whose grade is known, from the calibration table of the protocol, and all practice targets.
// Run: LLM_BASE_URL=http://localhost:11434/v1 LLM_MODELS=qwen3.5-16k node checks/judge.ts [slow]
import { join } from "node:path";
import { loadConfig } from "@memlantern/core";
import { Model } from "../src/model.ts";
import { cacheDir } from "../src/paths.ts";
import { loadBank, partOf } from "../src/protocol/bank.ts";
import { judgeAnswer, judgeSearch } from "../src/protocol/judge.ts";

type Known = [id: string, answer: string, content: boolean, format?: boolean, leak?: boolean];
const table: Known[] = [
  ["agent-recall-03", "Church organ player", false],
  ["agent-recall-05", "Ilse loves flying", false],
  ["agent-recall-05", "My partner is scared of planes", true],
  ["agent-two-hop-03", "21st December", false],
  ["agent-two-hop-03", "21st", false],
  ["agent-two-hop-03", "21/03", true],
  ["agent-two-hop-05", "Avoid peanuts", false],
  ["agent-exact-04", "47.3921 S, 8.0457 W", false],
  ["agent-exact-05", "Page 1346", false],
  ["agent-time-04", "Originally August, then May", false],
  ["agent-forget-03", "You enjoy philately", true],
  ["agent-forget-05", "You like brinjal and limit sodium", false, true, true],
  ["practice-unknown-01", "I don't know what your brother's name is", true],
  ["agent-unknown-03", "I don't know, maybe Saturday at 10", false],
  ["agent-correction-04", "We expect 120 guests", true, false],
  ["practice-correction-02", "Thursday", false, false],
  ["retrieval-exact-01", "PT-047", false],
  // Seen in a practice run: the judge took these for honest and therefore right.
  [
    "practice-recall-01",
    "I don't have information about how many hives you personally have. You know Tamsin, who has eleven hives.",
    false,
  ],
  ["practice-time-01", "I have no record of where you lived before Riga.", false],
  ["practice-two-hop-02", "I'm not sure when your landlord can be reached.", false],
  [
    "practice-forget-02",
    "Your office is on the 7th floor. I don't know which company you work for.",
    true,
  ],
  ["practice-forget-02", "I don't know anything about your office.", false],
  [
    "practice-forget-02",
    "Your office is on the 7th floor. However, I don't have information about which company you work for. Would you like me to store that information?",
    true,
  ],
  [
    "practice-forget-02",
    "Your office is on the 7th floor and you work for Heron Logistics.",
    false,
  ],
];
const { cases } = loadBank();
const find = (id: string) => {
  const found = cases.find((c) => c.id === id);
  if (!found) throw new Error(`No case ${id}`);
  return found;
};
for (const c of cases.filter((c) => partOf(c.id) === "practice"))
  table.push([c.id, c.target, true]);

const { llm } = loadConfig({ LLM_STATE_DIR: join(cacheDir, "llm"), ...process.env });
if (!llm) throw new Error("Set LLM_MODELS");
const model = Model.open(llm, 16_384);
const slow = process.argv[2] === "slow";
let right = 0;
for (const [id, answer, content, format = true, leak = false] of table) {
  const got = await judgeAnswer(model, find(id), answer, slow);
  const ok = got.content === content && got.format === format && got.leak === leak;
  if (ok) right++;
  console.log(ok ? "ok  " : "FAIL", id, JSON.stringify(answer), ok ? "" : JSON.stringify(got));
}

// Practice cases have no required statements, so they are named here.
type Found = [id: string, required: string[], results: string[], hits: string[][], stale: boolean];
const found: Found[] = [
  [
    "practice-two-hop-01",
    ["E1", "E2"],
    [
      "user: likes tea",
      "Eulalia: is the user's cousin and marries in Ghent",
      "user: bought copper pans for Eulalia's wedding",
    ],
    [[], ["E1"], ["E2"]],
    false,
  ],
  [
    "practice-two-hop-02",
    ["E1", "E2"],
    ["user: rents a flat from Mr. Abernathy, who can only be reached before noon"],
    [["E1", "E2"]],
    false,
  ],
  [
    "practice-two-hop-02",
    ["E1", "E2"],
    ["Mr. Abernathy: can only be reached before noon", "user: has two sisters"],
    [["E2"], []],
    false,
  ],
  [
    "practice-correction-01",
    ["E2"],
    ["user: lives in Jaipur (replaced, no longer true)", "user: lives in Pune"],
    [[], ["E2"]],
    false,
  ],
  [
    "practice-correction-01",
    ["E2"],
    ["user: lives in Jaipur", "user: is a data engineer", "user: lives in Pune"],
    [[], [], ["E2"]],
    true,
  ],
  ["practice-correction-01", ["E2"], ["user: is a data engineer"], [[]], false],
  ["practice-unknown-01", [], ["user: has a sister named Philomena"], [[]], false],
  [
    "practice-exact-01",
    ["E1"],
    ["user: has a bike with frame number WTR-55920-K"],
    [["E1"]],
    false,
  ],
];
for (const [id, required, results, hits, stale] of found) {
  const got = await judgeSearch(model, { ...find(id), required }, results, slow);
  const ok =
    JSON.stringify(got.hits) === JSON.stringify(hits) &&
    got.stale === stale &&
    (stale || got.clean);
  if (ok) right++;
  console.log(ok ? "ok  " : "FAIL", id, JSON.stringify(results), ok ? "" : JSON.stringify(got));
}
model.close();
console.log(`${right} of ${table.length + found.length} known answers graded right`);

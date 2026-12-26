// Real-model check for ingest. Prints every stored fact, so that invented ones can be spotted by eye.
// Run: LLM_BASE_URL=http://localhost:11434/v1 LLM_MODELS=qwen3.5-16k node checks/ingest.ts [dev|new|part of a name]
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { loadConfig, openEngine } from "@memlantern/core";
import { modelsDir } from "../src/paths.ts";
import { conversations } from "./ingest-conversations.ts";

const only = process.argv[2] ?? "";
const dir = mkdtempSync(join(tmpdir(), "ingest-check-"));
let wanted = 0;
let learned = 0;
let wrong = 0;
let answered = 0;
let calls = 0;
const chosen = conversations.filter(
  (conversation) => (conversation.set ?? "dev") === only || conversation.name.includes(only),
);
for (const [i, { name, parts, want, never, recall }] of chosen.entries()) {
  const engine = await openEngine(
    loadConfig({
      ...process.env,
      HOME: dir,
      MEMLANTERN_MODELS_DIR: modelsDir,
      MEMLANTERN_DB: join(dir, `${i}.db`),
    }),
    (warning) => console.log("  warning:", warning),
  );
  const started = performance.now();
  for (const messages of parts) {
    const result = await engine.ingest({ messages });
    calls += result.llmCalls;
    console.log(name, JSON.stringify(result));
  }
  const { facts, links } = await engine.export();
  const byId = new Map(facts.map((fact) => [fact.id, `${fact.subject}: ${fact.body}`]));
  for (const fact of facts) console.log(`  [${fact.state}] ${byId.get(fact.id)} (${fact.kind})`);
  for (const link of links)
    console.log(`  link: ${byId.get(link.from)} <-${link.label}-> ${byId.get(link.to)}`);
  const current = facts.filter((f) => f.state === "current").map((f) => `${f.subject}: ${f.body}`);
  for (const pattern of want) {
    if (current.some((text) => pattern.test(text))) learned++;
    else console.log("  MISSING", String(pattern));
  }
  for (const pattern of never) {
    const bad = current.filter((text) => pattern.test(text));
    if (bad.length > 0) console.log("  WRONG", String(pattern), bad);
    wrong += bad.length;
  }
  for (const [question, answer] of recall) {
    const top = await engine.recall({ query: question, limit: 3 });
    if (top.some((fact) => answer.test(fact.body))) answered++;
    else console.log("  NOT RECALLED", question, top[0]?.body);
  }
  wanted += want.length;
  console.log(`  ${Math.round((performance.now() - started) / 1000)} s`);
  await engine.close();
}
console.log(
  `learned ${learned}/${wanted}, wrong ${wrong}, answered ${answered}/${chosen.length} in the top 3, ${calls} LLM calls`,
);
rmSync(dir, { recursive: true });

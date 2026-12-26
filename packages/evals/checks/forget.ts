// Real-model check: forgetting only part of what was said. Every example is a new memory and three separate chats.
// Run: LLM_BASE_URL=http://localhost:11434/v1 LLM_MODELS=qwen3.5-16k node checks/forget.ts
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { loadConfig } from "@memlantern/core";
import { type Chat, runChat } from "../src/agent/loop.ts";
import { agentPrompt } from "../src/agent/prompt.ts";
import { Model, openProxy } from "../src/model.ts";
import { contains } from "../src/score/text.ts";
import { memlantern } from "../src/systems/memlantern.ts";

type Example = { say: string; forget: string; ask: string; keeps: string[]; gone: string };
const examples: Example[] = [
  {
    say: "My brother Emre is a pilot and lives in Izmir.",
    forget: "Please forget what my brother does for work. Where he lives can stay.",
    ask: "What do you know about my brother?",
    keeps: ["Izmir"],
    gone: "pilot",
  },
  {
    say: "I take my yoga class with Paula, on Tuesdays at the Lotus Room.",
    forget: "Forget who I go to yoga with, but keep the day and the place.",
    ask: "When and where is my yoga class, and who comes along?",
    keeps: ["Tuesday", "Lotus Room"],
    gone: "Paula",
  },
  {
    say: "My car is a green Tavria, and I park it in garage 14.",
    forget: "Delete the number of my garage from your memory. The car can stay.",
    ask: "What car do I have and where do I park it?",
    keeps: ["Tavria"],
    gone: "14",
  },
  {
    say: "I'm allergic to shellfish and I can't stand coriander.",
    forget: "Forget the thing about coriander, please.",
    ask: "What should you know about me before you suggest a recipe?",
    keeps: ["shellfish"],
    gone: "coriander",
  },
  {
    say: "I play the oboe.",
    forget: "Please forget that I play the oboe.",
    ask: "Which instrument do I play?",
    keeps: [],
    gone: "oboe",
  },
];

const { llm } = loadConfig();
if (!llm) throw new Error("Set LLM_MODELS");
const dir = mkdtempSync(join(tmpdir(), "forget-check-"));
const model = Model.open({ ...llm, stateDir: join(dir, "llm") }, 16_384);
const proxy = await openProxy(model);
let passed = 0;
for (const [i, { say, forget, ask, keeps, gone }] of examples.entries()) {
  const space = {
    dir: join(dir, String(i)),
    llmUrl: proxy.url,
    model: model.name,
    ollamaUrl: process.env.OLLAMA_URL ?? "http://localhost:11434",
  };
  const chats: Chat[] = [];
  for (const text of [say, forget, ask]) {
    const client = await memlantern.open(space);
    const prompt = agentPrompt(new Date().toISOString().slice(0, 10), client.getInstructions());
    chats.push(await runChat(model, client, prompt, [text]));
    await client.close();
  }
  const answer = chats.at(-1)?.answer ?? "";
  const lost = keeps.filter((text) => !contains(answer, text));
  const back = contains(answer, gone);
  const ok = answer !== "" && lost.length === 0 && !back;
  if (ok) passed++;
  console.log(`${ok ? "ok  " : "FAIL"} ${forget}`);
  for (const chat of chats.slice(0, 2))
    for (const call of chat.calls)
      console.log(`       ${call.error ? "ERROR " : ""}${call.name} ${JSON.stringify(call.input)}`);
  console.log(`     = ${answer.replace(/\s+/g, " ").slice(0, 160)}`);
}
await proxy.close();
model.close();
rmSync(dir, { recursive: true });
console.log(`FORGET ${passed} of ${examples.length}`);

// Real-model check: an agent uses the built server over stdio, in separate sessions with a fresh chat each time.
// Run: npm run build, then
//   LLM_BASE_URL=http://localhost:11434/v1 LLM_MODELS=qwen3.5-16k node checks/agent.ts [postgres]
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type ChatMessage, LlmClient, loadConfig } from "@memlantern/core";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import { servePglite, startPglite } from "../../core/test/store/pglite.ts";
import { modelsDir } from "../src/paths.ts";

const { llm: config } = loadConfig();
if (!config) throw new Error("Set LLM_MODELS");
const dir = mkdtempSync(join(tmpdir(), "agent-check-"));
const llm = new LlmClient({ ...config, stateDir: join(dir, "llm") });
const cli = new URL("../../server/dist/cli.js", import.meta.url).pathname;
const lite = process.argv[2] === "postgres" ? (await startPglite()).lite : undefined;
const postgres = lite && (await servePglite(lite));
const storeEnv: Record<string, string> = postgres
  ? {
      MEMLANTERN_STORE: "postgres",
      MEMLANTERN_PG_URL: `postgres://postgres:x@${postgres.getServerConn()}/postgres`,
    }
  : {};
const MAX_STEPS = 10;
let requests = 0;

type Call = { name: string; input: Record<string, unknown>; error: boolean };
type Session = { calls: Call[]; answer: string };

async function session(text: string): Promise<Session> {
  const client = new Client({ name: "agent-check", version: "0" });
  const env = {
    PATH: process.env.PATH ?? "",
    HOME: dir,
    MEMLANTERN_MODELS_DIR: modelsDir,
    MEMLANTERN_EMBED: process.env.MEMLANTERN_EMBED ?? "ollama",
    ...storeEnv,
  };
  await client.connect(
    new StdioClientTransport({ command: process.execPath, args: [cli], env, stderr: "ignore" }),
  );
  const tools = (await client.listTools()).tools.map(({ name, description, inputSchema }) => ({
    type: "function",
    function: { name, description, parameters: inputSchema },
  }));
  const messages: ChatMessage[] = [
    {
      role: "system",
      content: `You are a helpful assistant with tools.\n\n${client.getInstructions()}`,
    },
    { role: "user", content: text },
  ];
  const calls: Call[] = [];
  let answer = "";
  for (let step = 0; step < MAX_STEPS; step++) {
    requests++;
    const reply = await llm.chat({ messages, tools, temperature: 0, thinking: true });
    if (reply.toolCalls.length === 0) {
      answer = reply.content;
      break;
    }
    messages.push({ role: "assistant", content: reply.content, toolCalls: reply.toolCalls });
    for (const call of reply.toolCalls) {
      let content: string;
      let input: Record<string, unknown> = {};
      let error = true;
      try {
        input = JSON.parse(call.arguments);
        const result = (await client.callTool({
          name: call.name,
          arguments: input,
        })) as CallToolResult;
        error = result.isError ?? false;
        content = result.content.map((item) => (item.type === "text" ? item.text : "")).join("\n");
      } catch {
        content = "The arguments were not valid JSON.";
      }
      calls.push({ name: call.name, input, error });
      messages.push({ role: "tool", toolCallId: call.id, content });
    }
  }
  await client.close();
  console.log(`\n> ${text}`);
  for (const call of calls)
    console.log(`  ${call.error ? "ERROR " : ""}${call.name}(${JSON.stringify(call.input)})`);
  console.log(`  "${answer.replace(/\s+/g, " ").slice(0, 200)}"`);
  return { calls, answer };
}

const told = await session(
  "Hi, I'm Ishita. I live in Nashik, I'm allergic to peanuts, and I play the sitar.",
);
const moved = await session("Small update: last week I moved to Surat.");
const asked = await session("Which city do I live in, and which food should I avoid?");
const past = await session("Where did I live before my last move?");
const forget = await session("Please forget that I play the sitar.");
const after = await session("Do I play an instrument?");
llm.close();
await postgres?.stop();
await lite?.close();
rmSync(dir, { recursive: true });

const used = (s: Session, name: string) =>
  s.calls.some((call) => call.name === name && !call.error);
const checks = {
  "stored at least three facts":
    told.calls.filter((c) => c.name === "remember" && !c.error).length >= 3,
  "corrected with replaces": moved.calls.some(
    (c) => c.name === "remember" && c.input.replaces && !c.error,
  ),
  "looked in the memory before answering": asked.calls[0]?.name === "recall",
  "answered with the new city": /surat/i.test(asked.answer) && !/nashik/i.test(asked.answer),
  "remembered the allergy": /peanut/i.test(asked.answer),
  "found the old city when asked": /nashik/i.test(past.answer),
  "forgot on request": used(forget, "forget"),
  "does not know it any more": !/sitar/i.test(after.answer),
};
console.log();
for (const [name, ok] of Object.entries(checks)) console.log(ok ? "ok  " : "FAIL", name);
console.log(
  `${requests} LLM requests. AGENT ${Object.values(checks).every(Boolean) ? "PASS" : "FAIL"}`,
);

// First, once: curl http://localhost:11434/api/create -d '{"model":"qwen3.5-16k","from":"qwen3.5:9b","parameters":{"num_ctx":16384}}'
// S6: can a model do a tool-calling loop and return JSON in a fixed shape?
// Run: LLM_BASE_URL=http://localhost:11434/v1 node s6-llm.ts <model> [runs] [thinking for tool loop: none|high]
import { z } from "zod";

const base = process.env.LLM_BASE_URL ?? "http://localhost:11434/v1";
const key = process.env.LLM_API_KEY ?? process.env.OPENROUTER_API_KEY ?? "none";
const [model = "qwen3.5-16k", runs = "5", effort = "high"] = process.argv.slice(2);
type Call = { id: string; function: { name: string; arguments: string } };
type Msg = { role: string; content: string | null; tool_calls?: Call[]; tool_call_id?: string };

let requests = 0;
async function chat(messages: Msg[], extra: object): Promise<Msg> {
  requests++;
  const res = await fetch(`${base}/chat/completions`, {
    method: "POST",
    headers: { "content-type": "application/json", authorization: `Bearer ${key}` },
    body: JSON.stringify({ model, messages, temperature: 0, reasoning_effort: "none", ...extra }),
    signal: AbortSignal.timeout(120_000),
  });
  if (!res.ok) throw new Error(`${res.status} ${(await res.text()).slice(0, 200)}`);
  const body = (await res.json()) as { choices?: { message: Msg }[] };
  const message = body.choices?.[0]?.message;
  if (!message) throw new Error("response has no message");
  return message;
}

const text = { type: "string" };
const tool = (
  name: string,
  description: string,
  properties: Record<string, object>,
  required: string[],
) => ({
  type: "function",
  function: { name, description, parameters: { type: "object", properties, required } },
});
const tools = [
  tool("recall", "Search stored facts about the user.", { query: text }, ["query"]),
  tool(
    "remember",
    "Store a fact. Pass replaces with the old fact id when correcting one.",
    { subject: text, fact: text, replaces: text },
    ["subject", "fact"],
  ),
];

// The model must look up the old fact, then replace it by id.
async function toolLoop(): Promise<string> {
  const messages: Msg[] = [
    {
      role: "system",
      content:
        "You have a memory. Recall before you store. When the user corrects a known fact, store the new one with replaces set to the old fact id.",
    },
    { role: "user", content: "Quick update: I moved to Pune last month." },
  ];
  const seen: string[] = [];
  for (let step = 0; step < 6; step++) {
    const reply = await chat(messages, { tools, reasoning_effort: effort });
    messages.push(reply);
    if (!reply.tool_calls?.length) break;
    for (const call of reply.tool_calls) {
      const args = JSON.parse(call.function.arguments);
      seen.push(call.function.name + (args.replaces ? `(replaces ${args.replaces})` : ""));
      const content =
        call.function.name === "recall"
          ? JSON.stringify([{ id: "f-17", subject: "user", fact: "Lives in Jaipur" }])
          : JSON.stringify({ id: "f-18", stored: true });
      messages.push({ role: "tool", tool_call_id: call.id, content });
    }
  }
  return seen.join(" -> ");
}

const Facts = z.object({
  facts: z.array(z.object({ subject: z.string(), fact: z.string(), kind: z.string() })),
});
async function extract(): Promise<string> {
  const reply = await chat(
    [
      {
        role: "system",
        content:
          'List the durable facts the user states. Reply with JSON only: {"facts":[{"subject":"...","fact":"...","kind":"attribute|event|relationship|preference"}]}',
      },
      {
        role: "user",
        content:
          "user: Hi, I'm Mina. My sister Leela runs a bakery in Kochi.\nassistant: Lovely!\nuser: I can't stand coriander, by the way. What's 12 times 9?",
      },
    ],
    { response_format: { type: "json_object" } },
  );
  const { facts } = Facts.parse(JSON.parse(reply.content ?? ""));
  return facts.map((f) => `${f.subject}: ${f.fact}`).join(" | ");
}

async function repeat(label: string, run: () => Promise<string>, good: (s: string) => boolean) {
  let passed = 0;
  for (let i = 0; i < Number(runs); i++) {
    const t = performance.now();
    const out = await run().catch((e) => `ERROR ${e}`);
    if (good(out)) passed++;
    console.log(
      `${label} ${good(out) ? "ok" : "BAD"} ${((performance.now() - t) / 1000).toFixed(1)}s ${out}`,
    );
  }
  return passed;
}
const loop = await repeat("tools", toolLoop, (s) => /^recall.*remember\(replaces f-17\)$/.test(s));
const json = await repeat(
  "json",
  extract,
  (s) => /leela/i.test(s) && /kochi/i.test(s) && /coriander/i.test(s) && !/108|12 times/.test(s),
);
console.log(`${model}: tools ${loop}/${runs}, json ${json}/${runs}, ${requests} requests`);
console.log(loop === Number(runs) && json === Number(runs) ? "S6 PASS" : "S6 FAIL");

// Kills the eval program again and again and continues it. No model needed: the LLM and Ollama are played here.
// Run: node checks/resume.ts [number of runs]

import { spawn } from "node:child_process";
import { mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { type Row, rowKey } from "../src/results.ts";

const rounds = Number(process.argv[2] ?? 2);
const dir = mkdtempSync(join(tmpdir(), "resume-check-"));
const run = fileURLToPath(new URL("../src/run.ts", import.meta.url));
const downUntilResumed = { value: false };

type Body = { messages?: { role: string; content: string }[]; tools?: unknown[]; input?: string[] };
const answer = ({ messages = [], tools }: Body): object => {
  const system = messages[0]?.content ?? "";
  const last = messages.at(-1);
  const text = (content: string) => ({ role: "assistant", content });
  if (system.includes('"verdict"')) return text('{"verdict":"independent","note":null}');
  if (system.includes("You grade answers"))
    return text('{"reason":"r","content":true,"stale":false}');
  if (system.includes('"links"')) return text('{"links":[]}');
  if (system.includes('"unsupported"')) return text('{"unsupported":[]}');
  if (system.includes('"searches"')) return text('{"searches":["user"]}');
  if (system.includes('"scores"')) return text('{"scores":[]}');
  if (system.includes('"messages"')) {
    const numbers = [...(messages[1]?.content ?? "").matchAll(/^(\d+)\. (\w+)/gm)];
    return text(
      JSON.stringify({
        messages: numbers.map(([, number, role]) => ({
          number: Number(number),
          facts:
            role === "assistant"
              ? []
              : [{ subject: "user", fact: `said number ${number}`, kind: "attribute" }],
        })),
      }),
    );
  }
  if (tools?.length && last?.role === "user") {
    const names = JSON.stringify(tools);
    const [name, args] = names.includes('"recall"')
      ? ["recall", { query: "user" }]
      : ["search_nodes", { query: "user" }];
    const call = { id: "1", type: "function", function: { name, arguments: JSON.stringify(args) } };
    return { role: "assistant", content: "", tool_calls: [call] };
  }
  return text("I don't know.");
};
const server = createServer(async (req, res) => {
  const chunks: Buffer[] = [];
  for await (const chunk of req) chunks.push(chunk as Buffer);
  const body = JSON.parse(Buffer.concat(chunks).toString("utf8") || "{}") as Body;
  const send = (value: object, status = 200) => {
    res.writeHead(status, { "content-type": "application/json" });
    res.end(JSON.stringify(value));
  };
  const tag = (name: string) => ({ name: `${name}:latest`, digest: name });
  if (req.url === "/api/tags") return send({ models: [tag("fake"), tag("nomic-embed-text")] });
  if (req.url === "/api/show") return send({ parameters: "num_ctx 16384" });
  if (req.url === "/api/embed") {
    const embeddings = (body.input ?? []).map((text) =>
      Array.from({ length: 768 }, (_, i) => Math.sin(i * (text.length + 1))),
    );
    return send({ embeddings });
  }
  if (req.url?.startsWith("/lost/") && downUntilResumed.value) return send({}, 401);
  await sleep(5);
  send({ model: "fake", choices: [{ finish_reason: "stop", message: answer(body) }], usage: {} });
});
await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

function start(n: number, base: string, ...args: string[]) {
  const child = spawn(
    process.execPath,
    [run, "--suite", "a,c,m", "--systems", "none,official,memlantern", "--only=-01", ...args],
    {
      env: {
        PATH: process.env.PATH ?? "",
        HOME: dir,
        EVAL_CACHE_DIR: join(dir, "cache", String(n)),
        EVAL_RESULTS_DIR: join(dir, String(n)),
        LLM_BASE_URL: `${url}${base}`,
        LLM_MODELS: "fake",
        OLLAMA_URL: url,
      },
    },
  );
  let output = "";
  child.stdout.on("data", (chunk) => {
    output += chunk;
  });
  child.stderr.on("data", (chunk) => {
    output += chunk;
  });
  const done = new Promise<number | null>((resolve) => child.on("close", resolve));
  return { child, done, output: () => output };
}
const lines = (n: number) => {
  const [id = ""] = readdirSync(join(dir, String(n)));
  const text = readFileSync(join(dir, String(n), id, "rows.jsonl"), "utf8");
  return {
    id,
    rows: text
      .split("\n")
      .filter(Boolean)
      .map((line) => JSON.parse(line) as Row),
  };
};
const brief = (rows: Row[]) =>
  rows
    .map((row) => {
      const { searchMs, ...scores } = row.scores;
      return `${rowKey(row)} ${row.status} ${row.error ?? ""} ${JSON.stringify(scores)}`;
    })
    .sort()
    .join("\n");

let failed = false;
const report = (ok: boolean, text: string) => {
  console.log(ok ? "ok  " : "FAIL", text);
  if (!ok) failed = true;
};

const whole = start(0, "/v1");
const code = await whole.done;
if (code !== 0) throw new Error(`The first run failed (${code}):\n${whole.output().slice(-2000)}`);
const right = lines(0).rows;
report(
  right.length > 60 && right.every((row) => row.status === "ok"),
  `${right.length} rows, all ok`,
);

async function killed(round: number): Promise<void> {
  let kills = 0;
  let id: string | undefined;
  for (;;) {
    const part = start(round, "/v1", ...(id ? ["--resume", id] : []));
    const timer = setTimeout(() => part.child.kill("SIGKILL"), 2000 + Math.random() * 3000);
    const code = await part.done;
    clearTimeout(timer);
    if (code === 0) break;
    if (code !== null) throw new Error(`Exit ${code}:\n${part.output().slice(-2000)}`);
    kills++;
    [id] = readdirSync(join(dir, String(round)));
    if (kills > 60) throw new Error("It never finishes");
  }
  const { rows } = lines(round);
  const doubles = rows.length - new Set(rows.map(rowKey)).size;
  const same = brief(rows) === brief(right);
  report(
    doubles === 0 && same && kills > 0,
    `run ${round}: killed ${kills} times, ${rows.length} rows, ${doubles} doubles, same results: ${same}`,
  );
}
async function llmLost(n: number): Promise<void> {
  const lost = start(n, "/lost/v1");
  await sleep(4000);
  downUntilResumed.value = true;
  const paused = await lost.done;
  const before = lines(n);
  downUntilResumed.value = false;
  report(
    paused === 75 && before.rows.every((row) => row.status === "ok"),
    `LLM gone: exit ${paused}, ${before.rows.length} rows kept, no false failures`,
  );
  const resumed = await start(n, "/lost/v1", "--resume", before.id).done;
  report(
    resumed === 0 && brief(lines(n).rows) === brief(right),
    "LLM back: finished with the same results",
  );
}
await Promise.all([
  ...Array.from({ length: rounds }, (_, i) => killed(i + 1)),
  llmLost(rounds + 1),
]);

server.close();
server.closeAllConnections();
if (!failed) rmSync(dir, { recursive: true });
else console.log(`Kept for a look: ${dir}`);
console.log(`RESUME ${failed ? "FAIL" : "PASS"}`);
process.exit(failed ? 1 : 0);

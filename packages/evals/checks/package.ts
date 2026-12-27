// Packs the server, installs it in an empty folder and uses it through a real MCP client over stdio.
// Run: node checks/package.ts [a packed file]   (downloads sqlite-vec and the embedding model)
import { execFile, execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { promisify } from "node:util";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { servePglite, startPglite } from "../../core/test/store/pglite.ts";

const dir = mkdtempSync(join(tmpdir(), "memlantern-package-"));
const server = new URL("../../server", import.meta.url).pathname;
const npm = (...args: string[]) =>
  execFileSync("npm", args, { cwd: dir, encoding: "utf8", stdio: "pipe" });
const given = process.argv[2];
if (!given) npm("pack", server, "--pack-destination", dir);
const packed = given
  ? resolve(given)
  : join(dir, readdirSync(dir).find((name) => name.endsWith(".tgz")) as string);
npm("init", "-y");
npm("install", packed, "--no-audit", "--no-fund");
const size = execFileSync("du", ["-sh", join(dir, "node_modules")], { encoding: "utf8" }).split(
  "\t",
)[0];
const bin = join(dir, "node_modules/.bin/memlantern");
const PATH = process.env.PATH ?? "";

type Env = Record<string, string>;
async function open(env: Env): Promise<Client> {
  const client = new Client({ name: "package-check", version: "0" });
  await client.connect(
    new StdioClientTransport({
      command: bin,
      args: [],
      env: { PATH, HOME: dir, ...env },
      stderr: "inherit",
    }),
  );
  return client;
}
type Facts = { facts: { id: string; fact: string }[] };
const recall = async (client: Client, query: string) =>
  ((await client.callTool({ name: "recall", arguments: { query } })).structuredContent as Facts)
    .facts;
const command = async (env: Env, ...args: string[]) =>
  (await promisify(execFile)(bin, args, { env: { PATH, HOME: dir, ...env } })).stdout;

let failed = false;
const report = (name: string, ok: boolean) => {
  console.log(ok ? "ok  " : "FAIL", name);
  if (!ok) failed = true;
};

async function tryOut(store: string, env: Env): Promise<void> {
  const started = performance.now();
  let client = await open(env);
  const connected = Math.round(performance.now() - started);
  report(`${store}: six tools`, (await client.listTools()).tools.length === 6);
  for (const fact of ["lives in Jaipur", "is allergic to peanuts", "plays the violin"]) {
    await client.callTool({ name: "remember", arguments: { subject: "user", fact } });
  }
  const [old] = await recall(client, "Which city is their home?");
  await client.callTool({
    name: "remember",
    arguments: { subject: "user", fact: "lives in Pune", replaces: old?.id },
  });
  await client.close();

  client = await open(env);
  const facts = await recall(client, "Which city is their home?");
  const [violin] = await recall(client, "music");
  await client.callTool({ name: "forget", arguments: { id: violin?.id } });
  await client.close();
  const all = async () => JSON.parse(await command(env, "export", "--all")).facts.length;
  report(
    `${store}: the corrected fact is found after a restart, the old one is not`,
    facts.some((f) => f.fact === "lives in Pune") &&
      facts.every((f) => f.fact !== "lives in Jaipur"),
  );
  report(`${store}: export has the history`, (await all()) === 4);
  await command(env, "purge", "--yes");
  report(`${store}: purge deletes what was forgotten`, (await all()) === 3);
  console.log(`     connected in ${connected} ms`);
}

await tryOut("sqlite", {});
const { lite } = await startPglite();
const postgres = await servePglite(lite);
await tryOut("postgres", {
  MEMLANTERN_STORE: "postgres",
  MEMLANTERN_PG_URL: `postgres://postgres:x@${postgres.getServerConn()}/postgres`,
});
await postgres.stop();
await lite.close();

report(
  "no unwanted packages",
  [
    "sharp",
    "@img",
    "onnxruntime-node",
    "onnxruntime-web",
    "@huggingface",
    "pg",
    "@electric-sql",
  ].every((name) => !existsSync(join(dir, "node_modules", name))),
);
console.log(`installed size ${size}`);
console.log(failed ? "PACKAGE FAIL" : "PACKAGE PASS");
rmSync(dir, { recursive: true });
process.exit(failed ? 1 : 0);

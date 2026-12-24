// Packs the server, installs it in an empty folder and uses it through a real MCP client over stdio.
// Run: node checks/package.ts   (downloads sqlite-vec and the embedding model)
import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";

const dir = mkdtempSync(join(tmpdir(), "recallkit-package-"));
const server = new URL("../../server", import.meta.url).pathname;
const npm = (...args: string[]) =>
  execFileSync("npm", args, { cwd: dir, encoding: "utf8", stdio: "pipe" });
npm("pack", server, "--pack-destination", dir);
const tarball = readdirSync(dir).find((name) => name.endsWith(".tgz")) as string;
npm("init", "-y");
npm("install", join(dir, tarball), "--no-audit", "--no-fund");
const size = execFileSync("du", ["-sh", join(dir, "node_modules")], { encoding: "utf8" }).split(
  "\t",
)[0];
const bin = join(dir, "node_modules/.bin/recallkit");
const PATH = process.env.PATH ?? "";

async function open(): Promise<Client> {
  const client = new Client({ name: "package-check", version: "0" });
  const env = { PATH, HOME: dir };
  await client.connect(
    new StdioClientTransport({ command: bin, args: [], env, stderr: "inherit" }),
  );
  return client;
}
type Facts = { facts: { id: string; fact: string }[] };
const recall = async (client: Client, query: string) =>
  ((await client.callTool({ name: "recall", arguments: { query } })).structuredContent as Facts)
    .facts;

const started = performance.now();
let client = await open();
const connected = Math.round(performance.now() - started);
const tools = (await client.listTools()).tools.length;
for (const fact of ["lives in Jaipur", "is allergic to peanuts", "plays the violin"]) {
  await client.callTool({ name: "remember", arguments: { subject: "user", fact } });
}
const [old] = await recall(client, "Which city is their home?");
await client.callTool({
  name: "remember",
  arguments: { subject: "user", fact: "lives in Pune", replaces: old?.id },
});
await client.close();

client = await open();
const facts = await recall(client, "Which city is their home?");
await client.close();
const exported = JSON.parse(
  execFileSync(bin, ["export", "--all"], { env: { PATH, HOME: dir }, encoding: "utf8" }),
);

const checks = {
  "six tools": tools === 6,
  "the corrected fact is found after a restart": facts.some((f) => f.fact === "lives in Pune"),
  "the old one is not": facts.every((f) => f.fact !== "lives in Jaipur"),
  "export has the history": exported.facts.length === 4,
  "no unwanted packages": [
    "sharp",
    "@img",
    "onnxruntime-node",
    "onnxruntime-web",
    "@huggingface",
  ].every((name) => !existsSync(join(dir, "node_modules", name))),
};
for (const [name, ok] of Object.entries(checks)) console.log(ok ? "ok  " : "FAIL", name);
console.log(`installed size ${size}, connected in ${connected} ms`);
console.log(Object.values(checks).every(Boolean) ? "PACKAGE PASS" : "PACKAGE FAIL");
rmSync(dir, { recursive: true });

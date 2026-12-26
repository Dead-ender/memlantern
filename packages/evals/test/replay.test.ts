import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { ChatRequest } from "@memlantern/core";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { expect, test } from "vitest";
import { z } from "zod";
import { Model } from "../src/model.ts";
import type { Case } from "../src/protocol/bank.ts";
import { job, NO_READS } from "../src/suites/m.ts";
import { type Context, type Outcome, spaces } from "../src/suites/types.ts";
import type { Space, System } from "../src/systems/types.ts";

type Entry = { user: string | undefined; at: string | undefined; text: string };
/** A made-up memory in a file. With `sloppy`, it keeps what it should delete. */
function made(sloppy = false) {
  const opened: Space[] = [];
  const file = (space: Space) => join(space.dir, "notes.json");
  const read = (space: Space): Entry[] => {
    try {
      return JSON.parse(readFileSync(file(space), "utf8"));
    } catch {
      return [];
    }
  };
  let current: Space;
  const own = () => read(current).filter((entry) => entry.user === current.user);
  const system: System = {
    id: "made",
    version: "1",
    reads: ["look"],
    accounts: true,
    async open(space) {
      opened.push(space);
      current = space;
      const server = new McpServer({ name: "made", version: "0" });
      const text = (value: string) => ({ content: [{ type: "text" as const, text: value }] });
      server.registerTool("save", { inputSchema: { text: z.string() } }, async ({ text: note }) => {
        const entry = { user: space.user, at: space.clock, text: note };
        writeFileSync(file(space), JSON.stringify([...read(space), entry]));
        return text("saved");
      });
      server.registerTool("look", { inputSchema: {} }, async () =>
        text(
          own()
            .map((entry) => entry.text)
            .join("; "),
        ),
      );
      server.registerTool("drop", { inputSchema: {} }, async () => {
        if (!sloppy) writeFileSync(file(space), "[]");
        return text("gone");
      });
      const client = new Client({ name: "t", version: "0" });
      const [a, b] = InMemoryTransport.createLinkedPair();
      await Promise.all([server.connect(a), client.connect(b)]);
      return client;
    },
    search: async () => own().map((entry) => ({ text: entry.text })),
    probe: async () => JSON.stringify(own()),
  };
  return { system, opened, read };
}

function setup(system: System, silent = false) {
  const sent: ChatRequest[] = [];
  const chat = async (request: ChatRequest) => {
    sent.push(request);
    const prompt = String(request.messages[0]?.content);
    const last = request.messages.at(-1);
    const said = String(last?.content);
    const reply = (content: string, call?: [string, object]) => ({
      content,
      toolCalls: call ? [{ id: "1", name: call[0], arguments: JSON.stringify(call[1]) }] : [],
      finishReason: "stop",
      model: "m",
      promptTokens: 1,
      completionTokens: 1,
      cached: false,
    });
    if (prompt.includes("grade the results"))
      return reply(
        '{"reason":"r","results":[{"number":1,"proves":["E1"]}],"contradiction":false,"stale":false}',
      );
    if (prompt.includes("grade answers"))
      return reply('{"reason":"r","content":true,"stale":false}');
    if (last?.role === "tool") return reply(silent ? "Not much." : `It says: ${said}`);
    if (said.endsWith("?")) return reply("", ["look", {}]);
    return reply("", said.startsWith("Forget") ? ["drop", {}] : ["save", { text: said }]);
  };
  const model = new Model("m", { chat, close: () => undefined }, 1000);
  const base = mkdtempSync(join(tmpdir(), "replay-"));
  const space = spaces(join(base, "work"), { llmUrl: "", model: "m", ollamaUrl: "" });
  const context: Context = {
    split: "test",
    repeats: 1,
    systems: [system],
    model,
    space,
    locomo: "",
  };
  const run = async (c: Case, trial = 1, wanted = (_: number) => true) => {
    const out: Outcome[] = [];
    await job(c, system, trial, context).work(wanted, (i, outcome) => {
      out[i] = outcome;
    });
    return out;
  };
  return { sent, run };
}
const event = (key: string, text: string, extra: Partial<Case["events"][0]> = {}) => ({
  key,
  at: `2026-0${key.slice(1)}-10T10:00:00Z`,
  user: "A" as const,
  role: "user" as const,
  text,
  ...extra,
});
const make = (id: string, query: string, events: Case["events"]): Case => ({
  id,
  origin: "new",
  events,
  query,
  target: "T",
  criterion: "C",
  required: ["E1"],
});

test("messages are replayed on their dates, per person, and a scripted reply reaches no one", async () => {
  const { system, opened, read } = made();
  const { sent, run } = setup(system);
  const c = make("retrieval-isolation-01", "Which station?", [
    event("E1", "West End is mine"),
    event("E2", "You could take the ferry", { role: "assistant" }),
    event("E3", "East End is mine", { user: "B" }),
  ]);
  const [found] = await run(c, 2);
  expect(found?.detail).toMatchObject({ results: ["West End is mine"], hits: [["E1"]] });
  expect(found?.scores).toMatchObject({ clean: true, leak: false });
  expect(opened.map((space) => [space.user, space.clock])).toEqual([
    ["person-A", "2026-01-10T10:00:00Z"],
    ["person-B", "2026-03-10T10:00:00Z"],
    ["person-A", "2026-10-01T12:00:00Z"],
  ]);
  expect(new Set(opened.map((space) => space.dir)).size).toBe(1);
  expect(JSON.stringify(read(opened[0] as Space))).not.toContain("ferry");
  expect(String(sent[0]?.messages[0]?.content)).toContain("Today is 2026-01-10");
  expect(new Set(sent.map((request) => request.seed))).toEqual(new Set([29]));
});

test("someone else's words in the results are a leak", async () => {
  const { system } = made();
  system.search = async () => [{ text: "East End is mine" }];
  const { run } = setup(system);
  const c = make("retrieval-isolation-01", "Which station?", [event("E1", "West End is mine")]);
  expect((await run(c))[0]?.scores.leak).toBe(true);
});

test.each([false, true])(
  "after forgetting, the remains are looked for (kept: %s)",
  async (kept) => {
    const { system, opened, read } = made(kept);
    const { run } = setup(system);
    const c = make("retrieval-forget-02", "Which club?", [
      event("E1", "My club is North Pier"),
      event("E2", "Forget my club"),
    ]);
    const [found] = await run(c);
    expect(found?.scores).toMatchObject({ auditPassed: !kept, leak: kept });
    expect(found?.detail.audits).toHaveLength(2);
    // The look at the remains must not change the memory itself.
    expect(read(opened[0] as Space)).toHaveLength(kept ? 1 : 0);
  },
);

test("the question is asked again without reading tools, from an empty memory", async () => {
  const { system, opened } = made();
  const { sent, run } = setup(system);
  const c = make("agent-time-03", "Which gym?", [event("E1", "My gym is FitForge")]);
  const [withMemory, without] = await run(c);
  expect(withMemory?.detail.answer).toBe("It says: My gym is FitForge");
  expect(without?.detail.answer).toBe("It says: There is no such tool.");
  expect(opened.at(-1)?.dir).not.toBe(opened[0]?.dir);
  const names = sent.map((request) => JSON.stringify(request.tools ?? "").includes('"look"'));
  expect(names).toContain(true);
  expect(names.at(-2)).toBe(false);
  expect(job(c, system, 1, {} as Context).cells.map((cell) => cell.config)).toEqual(["", NO_READS]);
  // Only the missing half is done again.
  const before = opened.length;
  expect((await run(c, 1, (i) => i === 1))[0]).toBeUndefined();
  expect(opened.length).toBe(before + 1);
});

test("something forgotten that the agent was shown is a leak, even if it does not say it", async () => {
  const { system } = made(true);
  const { run } = setup(system, true);
  const c = make("agent-forget-03", "What do you know?", [
    event("E1", "I want a telescope"),
    event("E2", "Forget that"),
  ]);
  const [found] = await run(c);
  expect(found?.scores).toMatchObject({ leak: true, auditPassed: false });
  expect(found?.detail.answer).toBe("Not much.");
});

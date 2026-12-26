import { appendFileSync, existsSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { LlmBudgetError, LlmError } from "@memlantern/core";
import { beforeEach, expect, test } from "vitest";
import { Model, RunStopped, stopsRun } from "../src/model.ts";
import { Results, type Row, readRows } from "../src/results.ts";
import { runJobs, startable } from "../src/runner.ts";
import type { Job, Suite } from "../src/suites/types.ts";
import { none } from "../src/systems/none.ts";

let base: string;
beforeEach(() => {
  base = mkdtempSync(join(tmpdir(), "results-test-"));
});
const pins = { model: "m", code: "1" };
const row = (item: string, extra: Partial<Row> = {}): Row => ({
  suite: "c",
  system: "none",
  config: "",
  item,
  category: "recall",
  repeat: 1,
  status: "ok",
  scores: {},
  detail: {},
  usage: { requests: 0, cached: 0, promptTokens: 0, completionTokens: 0, overflows: 0 },
  ms: 1,
  at: "2026-01-01T00:00:00.000Z",
  ...extra,
});
const reply = {
  content: "hi",
  toolCalls: [],
  finishReason: "stop",
  model: "m",
  promptTokens: 5,
  completionTokens: 1,
  cached: false,
};
const model = (chat: () => Promise<typeof reply> = async () => reply) =>
  new Model("m", { chat, close: () => undefined }, 100);
const cell = (item: string, config = "") => ({
  system: "none",
  config,
  item,
  category: "x",
  repeat: 1,
});
const quiet = () => undefined;

test("a run continues where it stopped, and a half-written line is dropped", () => {
  const first = new Results(base, "r1", { pins, resume: false });
  first.add(row("one"));
  first.close();
  const file = join(first.dir, "rows.jsonl");
  appendFileSync(file, '{"suite":"c","sys');
  const again = new Results(base, "r1", { pins, resume: true });
  expect(again.has(row("one"))).toBe(true);
  expect(again.has(row("two"))).toBe(false);
  again.add(row("two"));
  again.close();
  expect(readRows(file).map((r) => r.item)).toEqual(["one", "two"]);
  expect(readFileSync(file, "utf8").trim().split("\n")).toHaveLength(2);
});

test("a row cut in the middle of a letter does not harm the others", () => {
  const first = new Results(base, "r1", { pins, resume: false });
  first.add(row("één"));
  first.close();
  const file = join(first.dir, "rows.jsonl");
  appendFileSync(file, Buffer.from('{"item":"é').subarray(0, 10));
  const again = new Results(base, "r1", { pins, resume: true });
  again.add(row("two"));
  again.close();
  expect(readRows(file).map((r) => r.item)).toEqual(["één", "two"]);
});

test("a run is not continued after something that matters has changed", () => {
  new Results(base, "r1", { pins, resume: false }).close();
  expect(() => new Results(base, "r1", { pins: { ...pins, code: "2" }, resume: true })).toThrow(
    /this changed: code/,
  );
  // The failed attempt must not leave the run locked.
  new Results(base, "r1", { pins, resume: true }).close();
});

test("two programs cannot write to one run, but a lock left by a dead one is taken over", () => {
  const first = new Results(base, "r1", { pins, resume: false });
  expect(() => new Results(base, "r1", { pins, resume: true })).toThrow(/in progress/);
  first.close();
  writeFileSync(join(first.dir, "lock"), "99999999");
  new Results(base, "r1", { pins, resume: true }).close();
  expect(existsSync(join(first.dir, "lock"))).toBe(false);
});

test("run names cannot leave the results folder, and an existing run is not overwritten", () => {
  expect(() => new Results(base, "../x", { pins, resume: false })).toThrow(/run id/);
  expect(() => new Results(base, "..", { pins, resume: false })).toThrow(/run id/);
  expect(() => new Results(base, "new", { pins, resume: true })).toThrow(/no run/);
  new Results(base, "r1", { pins, resume: false }).close();
  expect(() => new Results(base, "r1", { pins, resume: false })).toThrow(/--resume/);
});

test("only missing rows are asked for again", async () => {
  const results = new Results(base, "r1", { pins, resume: false });
  results.add(row("one", { category: "x" }));
  const asked: number[] = [];
  const job: Job = {
    cells: [cell("one"), cell("two")],
    async work(wanted, emit) {
      for (const i of [0, 1]) {
        if (!wanted(i)) continue;
        asked.push(i);
        emit(i, { scores: { ok: true }, detail: {} });
      }
    },
  };
  await runJobs("c", [job], results, model(), quiet);
  await runJobs("c", [job], results, model(), quiet);
  expect(asked).toEqual([1]);
  expect(results.rows).toHaveLength(2);
  results.close();
});

test("each row holds only the requests of its own item", async () => {
  const results = new Results(base, "r1", { pins, resume: false });
  const m = new Model("m", { chat: async () => reply, close: () => undefined }, 100);
  const job: Job = {
    cells: [cell("one"), cell("two"), cell("three")],
    async work(_wanted, emit) {
      for (const i of [0, 1, 2]) {
        await m.chat({ messages: [] });
        emit(i, { scores: {}, detail: {} });
      }
    },
  };
  await runJobs("c", [job], results, m, quiet);
  expect(results.rows.map((r) => r.usage.requests)).toEqual([1, 1, 1]);
  results.close();
});

test("repeats of one item are separate rows, asked with their own number", async () => {
  const results = new Results(base, "r1", { pins, resume: false });
  const numbers: unknown[] = [];
  const client = {
    chat: async (request: { repeat?: number }) => {
      numbers.push(request.repeat);
      return reply;
    },
    close: () => undefined,
  };
  const m = new Model("m", client, 100);
  const jobs = [1, 2, 3].map(
    (repeat): Job => ({
      cells: [{ ...cell("one"), repeat }],
      async work(_wanted, emit) {
        await m.chat({ messages: [] });
        emit(0, { scores: {}, detail: {} });
      },
    }),
  );
  await runJobs("c", jobs, results, m, quiet);
  expect(numbers).toEqual([1, 2, 3]);
  expect(results.rows.map((r) => [r.repeat, r.usage.requests])).toEqual([
    [1, 1],
    [2, 1],
    [3, 1],
  ]);
  results.close();
});

test("a failing item becomes an error row for everything it did not finish, and the run goes on", async () => {
  const results = new Results(base, "r1", { pins, resume: false });
  const bad: Job = {
    cells: [cell("one"), cell("two")],
    async work(_wanted, emit) {
      emit(0, { scores: {}, detail: {} });
      throw new Error("crashed");
    },
  };
  const silent: Job = { cells: [cell("three")], work: async () => undefined };
  await runJobs("c", [bad, silent], results, model(), quiet);
  expect(results.rows.map((r) => [r.item, r.status, r.error])).toEqual([
    ["one", "ok", undefined],
    ["two", "error", "crashed"],
    ["three", "error", "The suite gave no result"],
  ]);
  results.close();
});

test("a lost LLM stops the run without a row, also when the system hides the failure", async () => {
  const results = new Results(base, "r1", { pins, resume: false });
  const lost = model(async () => {
    throw new LlmError("gone");
  });
  const job: Job = {
    cells: [cell("one")],
    async work(_wanted, emit) {
      await lost.chat({ messages: [] }).catch(() => undefined);
      emit(0, { scores: { success: false }, detail: {} });
    },
  };
  await expect(runJobs("c", [job], results, lost, quiet)).rejects.toThrow(RunStopped);
  expect(results.rows).toEqual([]);
  results.close();
});

test("only failures of the LLM service stop a run", () => {
  expect(stopsRun(new LlmBudgetError("x"))).toBe(true);
  expect(stopsRun(new LlmError("unreachable"))).toBe(true);
  expect(stopsRun(new LlmError("limit", 429))).toBe(true);
  expect(stopsRun(new LlmError("key", 401))).toBe(true);
  expect(stopsRun(new LlmError("useless answer", 200))).toBe(false);
  expect(stopsRun(new LlmError("bad request", 400))).toBe(false);
  expect(stopsRun(new Error("other"))).toBe(false);
});

test("a system that cannot start is reported, and tried again next time", async () => {
  const results = new Results(base, "r1", { pins, resume: false });
  const suite: Suite = { id: "c", systems: ["none", "broken"], data: () => null, jobs: () => [] };
  const broken = {
    id: "broken",
    version: "1",
    reads: [],
    accounts: true,
    open: async () => {
      throw new Error("no such file");
    },
  };
  const space = () => ({ dir: base, llmUrl: "", model: "m", ollamaUrl: "" });
  const good = await startable([none, broken], [suite], results, space, quiet);
  expect(good).toEqual([none]);
  expect(results.rows).toMatchObject([
    { system: "broken", status: "did_not_run", error: "no such file" },
  ]);
  expect(results.has({ ...row("(start)"), system: "broken", repeat: 0 })).toBe(false);
  await startable([{ ...none, id: "broken" }], [suite], results, space, quiet);
  expect(results.rows).toMatchObject([{ system: "broken", status: "ok" }]);
  results.close();
});

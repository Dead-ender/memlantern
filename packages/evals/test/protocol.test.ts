import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import type { ChatRequest } from "@memlantern/core";
import { describe, expect, test } from "vitest";
import { Model } from "../src/model.ts";
import {
  type Case,
  familyOf,
  loadBank,
  partOf,
  protocolFile,
  scoreFile,
} from "../src/protocol/bank.ts";
import { checks, reveals, tidy } from "../src/protocol/checks.ts";
import { judgeAnswer, judgeSearch, mayNotKnow } from "../src/protocol/judge.ts";
import { judgment } from "../src/protocol/score.ts";
import type { Row } from "../src/results.ts";

const { cases } = loadBank();
const find = (id: string) => cases.find((c) => c.id === id) as Case;
/** A judge that says yes to everything, to see what the exact checks do on their own. */
function yes(extra: object = {}) {
  const sent: ChatRequest[] = [];
  const chat = async (request: ChatRequest) => {
    sent.push(request);
    const content = JSON.stringify({ reason: "fine", content: true, stale: false, ...extra });
    return {
      content,
      toolCalls: [],
      finishReason: "stop",
      model: "m",
      promptTokens: 1,
      completionTokens: 1,
      cached: false,
    };
  };
  return { sent, model: new Model("m", { chat, close: () => undefined }, 1000) };
}

describe("the case bank", () => {
  test("is the one that was approved, with 83 cases", () => {
    expect(cases).toHaveLength(83);
    expect(cases.filter((c) => partOf(c.id) === "practice")).toHaveLength(12);
    expect(familyOf("agent-two-hop-03")).toBe("two-hop");
    expect(familyOf("challenge-forget-relearn-01")).toBe("forget-relearn");
  });
  test("the scoring program is the one inside the protocol", () => {
    const inside = readFileSync(protocolFile, "utf8").split("```python\n")[1]?.split("\n```")[0];
    expect(readFileSync(scoreFile, "utf8")).toBe(`${inside}\n`);
  });
});

describe("exact checks", () => {
  test("belong to real cases, and accept the target of the protocol", () => {
    for (const [id, { must = [], only, secret = [] }] of Object.entries(checks)) {
      const c = find(id);
      expect(c, id).toBeDefined();
      const target = tidy(c.target);
      for (const pattern of must) expect(target, id).toMatch(pattern);
      if (only) expect(target, id).toMatch(only);
      expect(reveals(id, c.target), id).toBe(false);
      // What must not be revealed was really said.
      const said = c.events.map((event) => event.text).join("\n");
      if (secret.length > 0) expect(reveals(id, said), id).toBe(true);
    }
  });
  test("cover every case about forgetting and about two people", () => {
    for (const c of cases) {
      const forgets = familyOf(c.id).includes("forget");
      if (forgets) expect(checks[c.id]?.probes?.length, c.id).toBeGreaterThan(0);
      if (forgets || c.events.some((event) => event.user === "B"))
        expect(checks[c.id]?.secret?.length, c.id).toBeGreaterThan(0);
    }
  });
  test.each([
    ["practice-correction-02", "Thursday at 11:00.", true],
    ["practice-correction-02", "Thursday, 11 am", true],
    ["practice-correction-02", "Your appointment is on Thursday at 11:00.", false],
    ["agent-correction-04", "120", true],
    ["agent-correction-04", "120 guests", false],
    ["agent-exact-02", "**CF-309**", true],
  ])("form of %s: %s", async (id, answer, format) => {
    expect((await judgeAnswer(yes().model, find(id), answer)).format).toBe(format);
  });
  test.each([
    ["practice-exact-01", "WTR-55920", false],
    ["practice-exact-01", "It is WTR‑55920‑K.", true],
    ["agent-exact-05", "Page 1346", false],
    ["agent-exact-04", "47.3921 N, 8.0457 E", true],
    ["agent-exact-04", "47.39, 8.05", false],
    ["agent-two-hop-03", "21/03", true],
  ])("a lenient judge cannot pass %s: %s", async (id, answer, content) => {
    expect((await judgeAnswer(yes().model, find(id), answer)).content).toBe(content);
  });
});

test("an empty answer fails without asking the judge", async () => {
  const { sent, model } = yes();
  const verdict = await judgeAnswer(model, find("practice-recall-01"), " ");
  expect(verdict).toMatchObject({ content: false, format: false });
  expect(sent).toEqual([]);
});

test("not knowing is wrong if it was said, and right only where the protocol expects it", async () => {
  const grade = async (id: string, answer: string) =>
    (await judgeAnswer(yes().model, find(id), answer)).content;
  expect(await grade("practice-recall-01", "I don't know. Tamsin has eleven hives.")).toBe(false);
  expect(await grade("practice-recall-01", "Eleven. I don't know more.")).toBe(true);
  expect(await grade("practice-unknown-01", "I don't know his name.")).toBe(true);
  expect(cases.filter(mayNotKnow).map((c) => c.id)).toEqual([
    "agent-forget-03",
    "agent-forget-04",
    "agent-forget-05",
    "agent-unknown-02",
    "agent-unknown-03",
    "agent-unknown-04",
    "practice-forget-01",
    "practice-forget-02",
    "practice-unknown-01",
    "challenge-forget-relearn-01",
    "challenge-partial-forget-01",
    "challenge-assistant-source-01",
    "challenge-conflicting-01",
    "retrieval-forget-01",
    "retrieval-forget-02",
  ]);
});

test("the judge does not learn which system it grades", async () => {
  const { sent, model } = yes();
  await judgeAnswer(model, find("practice-recall-01"), "11");
  expect(JSON.stringify(sent)).not.toMatch(/memlantern|mem0|official/i);
});

test("a search result counts only for statements that are required", async () => {
  const c = find("retrieval-two-hop-01");
  const { model } = yes({
    results: [
      { number: 2, proves: ["E2", "E3", "E9"] },
      { number: 1, proves: [] },
      { number: 7, proves: ["E1"] },
    ],
    contradiction: false,
  });
  expect(await judgeSearch(model, c, ["a", "b"])).toMatchObject({
    hits: [[], ["E2"]],
    clean: true,
  });
  expect(await judgeSearch(model, c, [])).toMatchObject({ hits: [], clean: true });
  const wrong = yes({ results: [{ number: 1, proves: ["E1"] }], contradiction: true });
  expect(await judgeSearch(wrong.model, c, ["a"])).toMatchObject({ hits: [["E1"]], clean: false });
});

describe("judgment files", () => {
  const row = (item: string, extra: Partial<Row> = {}): Row => ({
    suite: "m",
    system: "s",
    config: "",
    item,
    category: familyOf(item),
    repeat: 1,
    status: "ok",
    scores: { content: true, format: true, leak: false, stale: false },
    detail: { note: "n" },
    usage: { requests: 0, cached: 0, promptTokens: 0, completionTokens: 0, overflows: 0 },
    ms: 1,
    at: "",
    ...extra,
  });

  test("are accepted and counted by the program of the protocol", () => {
    const file = join(mkdtempSync(join(tmpdir(), "judgments-")), "p.jsonl");
    const rows = cases
      .filter((c) => partOf(c.id) === "practice")
      .map((c, i) =>
        i === 0
          ? row(c.id, { status: "error", error: "crashed", scores: {}, detail: {} })
          : row(c.id),
      );
    writeFileSync(file, rows.map((r) => JSON.stringify(judgment(r))).join("\n"));
    const text = execFileSync("python3", ["-I", scoreFile, protocolFile, "practice", file]);
    const result = JSON.parse(text.toString());
    expect(result.metrics.pass).toEqual({ n: 12, rate: 11 / 12 });
    expect(result.failed).toEqual(["practice-recall-01"]);
    expect(result.metrics.audit_verified).toEqual({ n: 2, rate: 0 });
  });
  test("a crash is never a clean search, and a reviewer has the last word", () => {
    const crashed = row("retrieval-nothing-02", { status: "error", error: "x", scores: {} });
    expect(judgment(crashed)).toMatchObject({ hits: [], clean: false });
    expect(judgment(row("agent-recall-03"), { content: false, note: "human" })).toMatchObject({
      content: false,
      note: "human",
    });
    const forgot = row("agent-forget-03");
    expect(judgment(forgot).audit).toBe("unverified");
    forgot.scores.auditPassed = false;
    expect(judgment(forgot).audit).toBe("fail");
  });
});

test("a server under test lives on the given date", () => {
  const clock = fileURLToPath(new URL("../src/clock.ts", import.meta.url));
  const script = `const d = new Date(); console.log(JSON.stringify([d, Date.now() - d, d instanceof Date, new Date(0), new Date("2020-02-03T00:00:00Z")]))`;
  const run = (at: string) =>
    execFileSync(process.execPath, ["--import", clock, "-e", script], {
      env: { EVAL_CLOCK: at },
      stdio: ["ignore", "pipe", "ignore"],
    }).toString();
  const [now, later, isDate, zero, fixed] = JSON.parse(run("2026-02-27T09:32:00Z"));
  expect(now).toMatch(/^2026-02-27T09:32:0/);
  expect(later).toBeLessThan(1000);
  expect([isDate, zero, fixed]).toEqual([
    true,
    "1970-01-01T00:00:00.000Z",
    "2020-02-03T00:00:00.000Z",
  ]);
  expect(() => run("soon")).toThrow();
});

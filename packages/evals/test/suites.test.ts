import { findCredentials } from "@memlantern/core";
import { describe, expect, test } from "vitest";
import { background } from "../datasets/background.ts";
import { smallTalk } from "../datasets/small-talk.ts";
import { retrievalCases } from "../datasets/suite-a.ts";
import { agentTasks } from "../datasets/suite-c.ts";
import { secretCases } from "../datasets/suite-e.ts";
import { deviation, report, table } from "../src/report.ts";
import type { Row } from "../src/results.ts";
import { contains } from "../src/score/text.ts";
import { setups, talksOf } from "../src/suites/a.ts";
import { dated, fitting, isoDate, pick, readLocomo, sample } from "../src/suites/b.ts";
import { madeFact, percentile } from "../src/suites/d.ts";

const count = <T>(items: T[], key: (item: T) => string) =>
  items.reduce<Record<string, number>>((sum, item) => {
    sum[key(item)] = (sum[key(item)] ?? 0) + 1;
    return sum;
  }, {});

describe("datasets", () => {
  test("have the planned sizes and unique names", () => {
    expect(count(retrievalCases, (c) => c.split)).toEqual({ dev: 16 });
    expect(count(retrievalCases, (c) => c.category)).toEqual({
      direct: 3,
      "two-hop": 3,
      correction: 3,
      exact: 2,
      time: 2,
      nothing: 1,
      noise: 2,
    });
    expect(count(agentTasks, (t) => t.split)).toEqual({ dev: 70 });
    expect(count(secretCases, (c) => `${c.split} ${c.secret}`)).toMatchObject({
      "test true": 40,
      "test false": 40,
    });
    for (const items of [retrievalCases, agentTasks, secretCases]) {
      expect(new Set(items.map((item) => item.id)).size).toBe(items.length);
    }
  });

  test("every expected value was said, and small talk never says it", () => {
    for (const item of retrievalCases) {
      const said = item.talks.flatMap((talk) => talk.say).join("\n");
      for (const value of [...item.expect, ...(item.mustNot?.slice(0, 1) ?? [])])
        expect(contains(said, value), `${item.id} ${value}`).toBe(true);
      expect(item.expect.length === 0, item.id).toBe(item.category === "nothing");
      expect((item.mustNot?.length ?? 0) > 0, item.id).toBe(item.category === "correction");
      if (!item.noise) continue;
      const noise = smallTalk(item.noise, 1).map((m) => m.text);
      expect(noise).toHaveLength(item.noise);
      const all = talksOf(item)[0]?.messages ?? [];
      expect(all).toHaveLength(item.noise + (item.talks[0]?.say.length ?? 0));
      for (const [i, message] of all.entries())
        expect(message.role).toBe(i % 2 === 0 ? "user" : "assistant");
    }
  });

  test("the background facts answer no question and look like no old value", () => {
    expect(background).toHaveLength(60);
    for (const { subject, fact } of background) {
      const text = `${subject}: ${fact}`;
      for (const { id, expect: wanted, mustNot = [] } of retrievalCases)
        for (const value of [...wanted, ...mustNot])
          expect(contains(text, value), `${id}: ${text}`).toBe(false);
    }
  });

  test("the question of an agent task does not give the answer away", () => {
    for (const { id, chats, expect: wanted } of agentTasks) {
      expect(chats.length, id).toBeGreaterThan(1);
      const last = chats.at(-1)?.join(" ") ?? "";
      const earlier = chats.slice(0, -1).flat().join(" ");
      for (const value of wanted.all ?? []) {
        expect(contains(last, value), `${id} asks with ${value}`).toBe(false);
        expect(contains(earlier, value), `${id} never says ${value}`).toBe(true);
      }
    }
  });

  test("the development secrets are told apart (the test ones are only for the final run)", () => {
    for (const { id, text, secret } of secretCases.filter((c) => c.split === "dev"))
      expect(findCredentials(text).length > 0, id).toBe(secret);
  });
});

describe("LoCoMo", () => {
  const turn = (session: number, n: number) => ({
    speaker: n % 2 ? "Ada" : "Bo",
    dia_id: `D${session}:${n}`,
    text: `line ${n}`,
    ...(n === 2 ? { blip_caption: "a red boat" } : {}),
  });
  const make = (id: string) => ({
    sample_id: id,
    conversation: {
      speaker_a: "Ada",
      speaker_b: "Bo",
      ...Object.fromEntries(
        [1, 2, 3, 4, 5, 6].flatMap((s) => [
          [`session_${s}_date_time`, `1:56 pm on ${s} May, 2023`],
          [`session_${s}`, [turn(s, 1), turn(s, 2)]],
        ]),
      ),
    },
    qa: [1, 2, 3, 4, 5].flatMap((category) =>
      [1, 2, 3, 6].map((s) => ({
        question: `q${category}-${s}?`,
        ...(category === 5 ? { adversarial_answer: "trap" } : { answer: s }),
        category,
        evidence: [`D${s}:1`],
      })),
    ),
  });
  const all = readLocomo(JSON.stringify(Array.from({ length: 10 }, (_, i) => make(`conv-${i}`))));

  test("is read with dates, speakers and photos", () => {
    expect(all[0]?.talks).toHaveLength(6);
    expect(all[0]?.talks[0]).toEqual({
      date: "2023-05-01",
      messages: [
        { role: "user", name: "Ada", text: "line 1" },
        { role: "user", name: "Bo", text: "line 2 [shares a photo: a red boat]" },
      ],
    });
    expect(all[0]?.questions.find((q) => q.kind === "adversarial")?.answer).toBeNull();
    expect(isoDate("12:09 am on 13 September, 2023")).toBe("2023-09-13");
    expect(() => isoDate("yesterday")).toThrow(/date/);
  });

  test("dev uses another conversation than test, and only questions it can answer", () => {
    const [dev] = sample(all, "dev");
    const tested = sample(all, "test");
    expect(tested).toHaveLength(5);
    expect(tested.map((c) => c.id)).not.toContain(dev?.id);
    expect(dev?.talks).toHaveLength(4);
    expect(dev?.questions.every((q) => q.sessions.every((s) => s <= 4))).toBe(true);
    expect(count(dev?.questions ?? [], (q) => q.kind)).toEqual({
      "multi-hop": 3,
      time: 3,
      "open-domain": 3,
      "single-hop": 3,
      adversarial: 3,
    });
    expect(sample(all, "test")).toEqual(tested);
  });

  test("test leaves out the questions of the first run, which have been studied", () => {
    const many = make("conv-1");
    many.qa = Array.from({ length: 20 }, (_, i) => ({
      question: `q${i}?`,
      answer: i,
      category: 4,
      evidence: ["D1:1"],
    }));
    const [conversation] = readLocomo(JSON.stringify([many]));
    const tested = sample(readLocomo(JSON.stringify([many])), "test")[0]?.questions ?? [];
    const first = pick(conversation?.questions ?? [], 5, 7).map((q) => q.id);
    expect(tested).toHaveLength(10);
    expect(tested.filter((q) => first.includes(q.id))).toEqual([]);
  });

  test("every system gets the same room for its results, and results are never cut in the middle", () => {
    expect(fitting(["aaaa", "bbbb", "cccc"], 9)).toEqual(["aaaa", "bbbb"]);
    expect(fitting(["aaaa", "bbbbbb", "c"], 8)).toEqual(["aaaa"]);
    expect(fitting([], 8)).toEqual([]);
    expect(dated({ text: "has a cat", on: "2023-05-08" })).toBe("[2023-05-08] has a cat");
    expect(dated({ text: "has a cat" })).toBe("has a cat");
  });

  test("the choice does not depend on the order of the file", () => {
    const items = Array.from({ length: 50 }, (_, i) => ({ id: `q${i}` }));
    expect(pick([...items].reverse(), 5, 7)).toEqual(pick(items, 5, 7));
    expect(pick(items, 5, 8)).not.toEqual(pick(items, 5, 7));
  });
});

test("made-up facts are all different", () => {
  const facts = Array.from({ length: 50_000 }, (_, i) => JSON.stringify(madeFact(i)));
  expect(new Set(facts).size).toBe(50_000);
});

test("percentiles", () => {
  expect(percentile([5, 1, 3], 0.5)).toBe(3);
  expect(
    percentile(
      Array.from({ length: 100 }, (_, i) => i + 1),
      0.95,
    ),
  ).toBe(95);
  expect(percentile([4], 0.95)).toBe(4);
});

describe("report", () => {
  const meta = { id: "r", startedAt: "now", pins: { split: "test" }, info: {} };
  const row = (extra: Partial<Row>): Row => ({
    suite: "c",
    system: "memlantern",
    config: "",
    item: "t1",
    category: "recall",
    repeat: 1,
    status: "ok",
    scores: { success: true, toolCalls: 2, failedCalls: 0, outOfSteps: false },
    detail: {},
    usage: { requests: 1, cached: 0, promptTokens: 10, completionTokens: 5, overflows: 0 },
    ms: 2000,
    at: "",
    ...extra,
  });

  test("a crash counts as a failure, and is shown", () => {
    const text = report(
      meta,
      [row({}), row({ item: "t2", status: "error", error: "crashed", scores: {} })],
      { complete: true },
    );
    expect(text).toContain("| memlantern | 2 | 1 | 50% |");
    expect(text).toContain("| memlantern | t2 | crashed |");
  });
  test("a system that did not run is named; a run that is not finished says so", () => {
    const absent = row({ system: "mem0", item: "(start)", status: "did_not_run", error: "why" });
    const text = report(meta, [row({}), absent], { complete: false });
    expect(text).toContain("**mem0 did not run:** why");
    expect(text).toContain("not finished");
    expect(text).not.toContain("| mem0 | 1");
  });
  test("a system that broke down half way is not hidden by its earlier rows", () => {
    const absent = row({ item: "(start)", status: "did_not_run", error: "why" });
    const text = report(meta, [row({}), absent], { complete: true });
    expect(text).toContain("**memlantern did not run to the end:** why");
    expect(text).toContain("| memlantern | 1 | 1 | 100% |");
  });
  test("prompts over the limit are named in every suite, without claiming that they were cut", () => {
    const usage = { requests: 1, cached: 0, promptTokens: 9, completionTokens: 0, overflows: 1 };
    const text = report(meta, [row({ usage })], { complete: true });
    expect(text).toContain("1 rows had prompts longer than the limit set for the model");
    expect(text).toContain(
      "Some model servers drop the start of such a prompt, others read all of it",
    );
    expect(report(meta, [row({})], { complete: true })).not.toContain("rows had prompts");
  });
  test("a run during which the code was edited says so", () => {
    expect(report(meta, [row({})], { complete: true, mixed: true })).toContain("mix two versions");
    expect(report(meta, [row({})], { complete: true })).not.toContain("mix two versions");
  });
  test("tasks that need no memory give a warning", () => {
    expect(report(meta, [row({ system: "none" })], { complete: true })).toContain("**Warning:**");
  });
  test("cells cannot break the table", () => {
    expect(table(["a"], [["x|y\nz"]])).toBe("| a |\n| --- |\n| x\\|y z |");
    expect(deviation([1, 3])).toBeCloseTo(Math.SQRT2);
    expect(deviation([1])).toBe(0);
  });
});

test("every search setup is one that memlantern knows", async () => {
  const { loadConfig } = await import("@memlantern/core");
  for (const env of Object.values(setups))
    expect(() => loadConfig({ ...env, LLM_MODELS: "m" })).not.toThrow();
});

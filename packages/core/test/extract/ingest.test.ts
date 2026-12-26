import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { Engine } from "../../src/engine.ts";
import { ConfigError, InvalidInputError, LlmError } from "../../src/errors.ts";
import { LlmClient } from "../../src/llm/client.ts";
import { SqliteStore } from "../../src/store/sqlite/store.ts";
import { fakeEmbedder } from "../fakes.ts";

type Kind = "facts" | "conflict" | "links";
type Reply = object | string | Error | (() => Promise<object>);
const fact = (subject: string, text: string, ...from: number[]) => ({
  subject,
  fact: text,
  kind: "attribute",
  from,
});
/** Turns a list of facts into the answer format, with an entry for every numbered message. */
function perMessage(list: ReturnType<typeof fact>[], prompt: string): object {
  const shown = [...prompt.matchAll(/^(\d+)\. /gm)].map((match) => Number(match[1]));
  const numbers = [...new Set([...shown, ...list.flatMap((item) => item.from)])];
  return {
    messages: numbers.map((number) => ({
      number,
      facts: list.filter((item) => item.from.includes(number)),
    })),
  };
}

let dir: string;
let store: SqliteStore;
let llm: LlmClient;
let engine: Engine;
let embedder: ReturnType<typeof fakeEmbedder>;
let warnings: string[];
/** Everything that was sent to the LLM, by prompt. */
let sent: { kind: Kind; text: string }[];
/** Answers in order for each prompt. With none left: no facts, "independent", no links. */
let replies: Record<Kind, Reply[]>;

beforeEach(async () => {
  dir = mkdtempSync(join(tmpdir(), "ingest-"));
  store = new SqliteStore(join(dir, "m.db"));
  embedder = fakeEmbedder();
  await store.open({ embedModel: embedder.id, embedDim: embedder.dim });
  sent = [];
  warnings = [];
  replies = { facts: [], conflict: [], links: [] };
  llm = new LlmClient(
    {
      baseUrl: "http://localhost:1/v1",
      apiKey: undefined,
      models: ["m"],
      rpm: null,
      maxRequestsPerDay: null,
      maxUsd: 0,
      stateDir: dir,
      timeoutMs: 1000,
    },
    {
      sleep: async () => undefined,
      fetch: async (_, init) => {
        const { messages } = JSON.parse(String(init.body)) as { messages: { content: string }[] };
        const system = messages[0]?.content ?? "";
        const kind = system.includes('"verdict"')
          ? "conflict"
          : system.includes('"links"')
            ? "links"
            : "facts";
        sent.push({
          kind,
          text: messages
            .slice(1)
            .map((m) => m.content)
            .join("\n"),
        });
        const none = {
          facts: { facts: [] },
          conflict: { verdict: "independent", note: null },
          links: { links: [] },
        };
        const next = replies[kind].shift() ?? none[kind];
        const reply = typeof next === "function" ? await next() : next;
        if (reply instanceof Error) throw reply;
        const content =
          typeof reply === "string"
            ? reply
            : JSON.stringify(
                "facts" in reply
                  ? perMessage(reply.facts as ReturnType<typeof fact>[], messages[1]?.content ?? "")
                  : reply,
              );
        return Response.json({ choices: [{ finish_reason: "stop", message: { content } }] });
      },
    },
  );
  engine = new Engine({
    store,
    embedder,
    llm,
    owner: "o",
    namespace: "n",
    compareMin: 0.3,
    onWarning: (w) => warnings.push(w),
  });
});
afterEach(async () => {
  llm.close();
  await store.close();
  rmSync(dir, { recursive: true });
});

const say = (...texts: string[]) => texts.map((text) => ({ role: "user", text }));
const facts = (...list: object[]) => replies.facts.push({ facts: list });
const bodies = async () =>
  (await engine.export()).facts.filter((f) => f.state === "current").map((f) => f.body);
const count = (kind: Kind) => sent.filter((s) => s.kind === kind).length;

describe("learning facts", () => {
  test("stores what the model found, with its source", async () => {
    facts(fact("user", "lives in Pune", 2));
    const result = await engine.ingest({ messages: say("hello", "I live in Pune") });
    expect(result).toMatchObject({
      added: 1,
      replaced: 0,
      links: 0,
      llmCalls: 1,
      failedBatches: 0,
    });
    const [stored] = (await engine.export()).facts;
    expect(stored).toMatchObject({ subject: "user", body: "lives in Pune", origin: "extracted" });
    await engine.forget({ id: stored?.id ?? "" });
    expect(await engine.searchHistory({ query: "Pune" })).toEqual([]);
    expect(await engine.searchHistory({ query: "hello" })).toHaveLength(1);
  });
  test("a repeat is skipped, and forgetting hides both messages", async () => {
    facts(fact("user", "lives in Pune", 1));
    await engine.ingest({ messages: say("I live in Pune") });
    facts(fact("user", "is living in Pune", 1));
    replies.conflict.push({ verdict: "same", note: 1 });
    expect(await engine.ingest({ messages: say("still living in Pune") })).toMatchObject({
      added: 0,
      replaced: 0,
    });
    facts(fact("User", "Lives in Pune", 1));
    await engine.ingest({ messages: say("Pune as I said") });
    expect(count("conflict")).toBe(1);
    const [stored] = (await engine.export()).facts;
    await engine.forget({ id: stored?.id ?? "" });
    expect(await engine.searchHistory({ query: "Pune" })).toEqual([]);
  });
  test("a correction replaces the old fact", async () => {
    const old = await engine.remember({ subject: "user", fact: "lives in Jaipur" });
    facts(fact("user", "lives in Pune", 1));
    replies.conflict.push({ verdict: "replaces", note: 1 });
    expect(await engine.ingest({ messages: say("I moved to Pune") })).toMatchObject({
      added: 0,
      replaced: 1,
    });
    const all = (await engine.export()).facts;
    expect(all.map((f) => [f.body, f.state, f.replaces])).toEqual([
      ["lives in Jaipur", "replaced", null],
      ["lives in Pune", "current", old.fact.id],
    ]);
  });
  test("a correction within one conversation follows the order of the messages", async () => {
    facts(fact("user", "lives in Pune", 3), fact("user", "lives in Jaipur", 1));
    replies.conflict.push({ verdict: "replaces", note: 1 });
    await engine.ingest({ messages: say("I live in Jaipur", "hm", "sorry, Pune") });
    expect(await bodies()).toEqual(["lives in Pune"]);
  });
  test("facts from one message do not replace each other, but can still correct older ones", async () => {
    facts(fact("user", "works as a baker", 1));
    await engine.ingest({ messages: say("I am a baker") });
    facts(fact("user", "works as a biologist", 1), fact("user", "works there since Monday", 1));
    replies.conflict.push(
      { verdict: "replaces", note: 1 },
      // The model takes the detail for a newer value of the job.
      { verdict: "replaces", note: 1 },
    );
    await engine.ingest({ messages: say("I work as a biologist since Monday") });
    expect((await bodies()).sort()).toEqual(["works as a biologist", "works there since Monday"]);
  });
  test("after a wrong answer about the same message, the older facts are compared again", async () => {
    facts(fact("user", "lives in Jaipur", 1));
    await engine.ingest({ messages: say("I live in Jaipur") });
    facts(fact("user", "lives in a flat", 1), fact("user", "lives in Pune", 1));
    replies.conflict.push(
      { verdict: "independent", note: null },
      async () => {
        const notes = sent.at(-1)?.text ?? "";
        return {
          verdict: "replaces",
          note: Number(/Note (\d): "user: lives in a flat"/.exec(notes)?.[1]),
        };
      },
      { verdict: "replaces", note: 1 },
    );
    await engine.ingest({ messages: say("I live in a flat in Pune now") });
    expect(sent.filter((s) => s.kind === "conflict").at(-1)?.text).not.toContain("flat");
    expect((await bodies()).sort()).toEqual(["lives in Pune", "lives in a flat"]);
  });
  test("a fuller version from the same message still replaces the shorter one", async () => {
    facts(fact("user", "has a dog", 1), fact("user", "has a brown dog", 1));
    replies.conflict.push({ verdict: "replaces", note: 1 });
    await engine.ingest({ messages: say("I have a dog, a brown dog") });
    expect(await bodies()).toEqual(["has a brown dog"]);
  });
  test("in a conversation between people with names, the speaker is not called user", async () => {
    facts(fact("user", "sold nine cups", 1), fact("User", "likes tea", 2));
    await engine.ingest({
      messages: [
        { role: "Wenda", text: "I sold nine cups" },
        { role: "user", text: "I like tea" },
      ],
    });
    expect((await engine.export()).facts.map((f) => f.subject)).toEqual(["Wenda", "User"]);
  });
  test("facts under the user's own name are filed under user", async () => {
    facts(
      fact("Rohan", "is the user", 1),
      fact("rohan", "drives a van", 1),
      fact("Farah", "is Rohan's wife", 2),
    );
    await engine.ingest({ messages: say("I'm Rohan, I drive a van", "Farah is my wife") });
    expect((await engine.export()).facts.map((f) => `${f.subject}: ${f.body}`)).toEqual([
      "user: is named Rohan",
      "user: drives a van",
      "Farah: is Rohan's wife",
    ]);
    facts(fact("user", "is called Mina", 1), fact("Mina", "likes plums", 2));
    await engine.ingest({ messages: say("call me Mina", "plums are great") });
    expect((await engine.export()).facts.at(-1)).toMatchObject({
      subject: "user",
      body: "likes plums",
    });
  });
  test("a name that someone else mentions is not the user's", async () => {
    facts(
      fact("Wenda", "is called Wen", 1),
      fact("Wen", "sings", 1),
      fact("Mina", "is the user", 1),
    );
    await engine.ingest({ messages: [{ role: "Wenda", text: "I'm Wen, I sing" }] });
    expect((await engine.export()).facts.map((f) => f.subject)).toEqual(["Wenda", "Wen", "Mina"]);
  });
  test("independent facts are both kept", async () => {
    await engine.remember({ subject: "user", fact: "lives in Pune" });
    facts(fact("user", "lives with two cats", 1));
    await engine.ingest({ messages: say("two cats live with me") });
    expect(await bodies()).toEqual(["lives in Pune", "lives with two cats"]);
  });
  test("an older conversation that is added late never lends its words to the newer fact", async () => {
    const at = (year: number) => `${year}-01-01T00:00:00Z`;
    facts(fact("user", "lives in Pune", 1), fact("user", "drives a van", 1));
    await engine.ingest({ messages: [{ role: "user", text: "Pune, with my van", at: at(2025) }] });
    const said = async () => (await engine.recall({ query: "lives in Pune" }))[0]?.heard?.text;
    expect(await said()).toBe("Pune, with my van");
    facts(fact("user", "lives in Jaipur", 1));
    replies.conflict.push({ verdict: "replaces", note: 1 });
    await engine.ingest({ messages: [{ role: "user", text: "Jaipur is home", at: at(2024) }] });
    expect(await said()).toBe("Pune, with my van");
    const van = (await engine.export()).facts.find((f) => f.body === "drives a van");
    await engine.remember({ subject: "user", fact: "drives a bus", replaces: van?.id ?? "" });
    expect(await said()).toBeUndefined();
  });
  test("a message keeps the day it had for the speaker, also when it is another day in London", async () => {
    facts(fact("user", "saw Ravi", 1));
    const at = "2026-01-31T20:00:00-08:00";
    await engine.ingest({ messages: [{ role: "user", text: "I saw Ravi yesterday", at }] });
    const [found] = await engine.recall({ query: "saw Ravi" });
    expect(found?.heard).toMatchObject({ at: "2026-02-01T04:00:00.000Z", day: "2026-01-31" });
    expect((await engine.searchHistory({ query: "Ravi" }))[0]?.day).toBe("2026-01-31");
  });
  test("without a time, a message was said today, as the calendar of this computer has it", async () => {
    const zone = process.env.TZ;
    vi.useFakeTimers({ now: new Date("2026-02-01T04:00:00Z"), toFake: ["Date"] });
    process.env.TZ = "America/Los_Angeles";
    try {
      await engine.ingest({ messages: [{ role: "user", text: "I saw Ravi yesterday" }] });
      expect((await engine.searchHistory({ query: "Ravi" }))[0]?.day).toBe("2026-01-31");
      expect(sent[0]?.text).not.toContain("2026");
    } finally {
      vi.useRealTimers();
      if (zone === undefined) delete process.env.TZ;
      else process.env.TZ = zone;
    }
  });
  test("an older conversation does not overwrite a newer fact", async () => {
    const at = (year: number) => `${year}-01-01T00:00:00Z`;
    facts(fact("user", "lives in Pune", 1));
    await engine.ingest({ messages: [{ role: "user", text: "Pune now", at: at(2024) }] });
    facts(fact("user", "lives in Jaipur", 1));
    replies.conflict.push({ verdict: "replaces", note: 1 });
    await engine.ingest({ messages: [{ role: "user", text: "Jaipur now", at: at(2023) }] });
    expect(await bodies()).toEqual(["lives in Pune"]);
    facts(fact("user", "lives in Delhi", 1));
    replies.conflict.push({ verdict: "replaces", note: 1 });
    await engine.ingest({ messages: [{ role: "user", text: "Delhi now", at: at(2025) }] });
    expect(await bodies()).toEqual(["lives in Delhi"]);
  });
  test("facts about the same subject are not linked", async () => {
    facts(fact("user", "likes tea", 1), fact("User", "likes plums", 1));
    replies.links.push({ links: [{ from: 1, to: 2, label: "same person" }] });
    expect(await engine.ingest({ messages: say("tea and plums") })).toMatchObject({ links: 0 });
  });
  test("the days around each date are written out, so that the model does not have to count", async () => {
    const at = (day: number) => ({ role: "user", text: "hi there", at: `2026-03-0${day}` });
    await engine.ingest({ messages: [at(2), at(2), at(3)] });
    const text = sent[0]?.text ?? "";
    expect(text.match(/Days before/g)).toHaveLength(2);
    expect(text).toContain("Days before 2026-03-02: Monday 2026-02-23, Tuesday 2026-02-24,");
    expect(text).toContain("Sunday 2026-03-01. Days after: Tuesday 2026-03-03,");
    expect(text).toContain("Monday 2026-03-09.");
    sent.length = 0;
    await engine.ingest({ messages: [at(4), at(5), at(6), at(7)] });
    expect(sent[0]?.text).not.toContain("Days before");
    sent.length = 0;
    await engine.ingest({ messages: say("no date here") });
    expect(sent[0]?.text).not.toContain("Days before");
  });
  test("the model sees the speaker's own date with its weekday", async () => {
    await engine.ingest({
      messages: [{ role: "user", text: "hi", at: "2026-08-03T00:30:00+05:30" }],
    });
    expect(sent[0]?.text).toContain("user (Monday 2026-08-03)");
    await engine.ingest({ messages: say("no date") });
    expect(sent[1]?.text).toContain('1. user: "no date"');
  });
  test("a correction with only a date counts for that whole day", async () => {
    await engine.remember({ subject: "user", fact: "lives in Jaipur" });
    facts(fact("user", "lives in Pune", 1));
    replies.conflict.push({ verdict: "replaces", note: 1 });
    const today = new Date().toISOString().slice(0, 10);
    await engine.ingest({ messages: [{ role: "user", text: "Pune now", at: today }] });
    expect(await bodies()).toEqual(["lives in Pune"]);
  });
  test("links use the notes shown to the model, and must include a new fact", async () => {
    await engine.remember({ subject: "Leela", fact: "runs a bakery in Kochi" });
    await engine.remember({ subject: "Ravi", fact: "runs a bakery class" });
    facts(fact("user", "runs a bakery with Leela", 1));
    replies.links.push({
      links: [
        { from: 1, to: 2, label: "partner" },
        { from: 2, to: 3, label: "old" },
        { from: 1, to: 1, label: "self" },
      ],
    });
    expect(await engine.ingest({ messages: say("Leela and I run it") })).toMatchObject({
      links: 1,
    });
    expect((await engine.export()).links).toHaveLength(1);
  });
  test("a link label with a credential is dropped", async () => {
    await engine.remember({ subject: "Leela", fact: "likes tea" });
    facts(fact("user", "likes tea with Leela", 1));
    replies.links.push({ links: [{ from: 1, to: 2, label: "password: Mango42tree" }] });
    expect(await engine.ingest({ messages: say("tea with Leela") })).toMatchObject({ links: 0 });
  });
  test("a fact that changes while the model is thinking is looked at again", async () => {
    const old = await engine.remember({ subject: "user", fact: "lives in Jaipur" });
    facts(fact("user", "lives in Pune", 1));
    replies.conflict.push(
      async () => {
        await engine.remember({ subject: "user", fact: "lives in Agra", replaces: old.fact.id });
        return { verdict: "replaces", note: 1 };
      },
      { verdict: "replaces", note: 1 },
    );
    const at = "2099-01-01T00:00:00Z";
    await engine.ingest({ messages: [{ role: "user", text: "I moved to Pune", at }] });
    expect(await bodies()).toEqual(["lives in Pune"]);
  });
  test("session facts stay in their session", async () => {
    facts(fact("user", "is testing a demo", 1));
    await engine.ingest({ messages: say("testing a demo"), session: "s1" });
    expect(await engine.recall({ query: "demo" })).toEqual([]);
    expect(await engine.recall({ query: "demo", session: "s1" })).toHaveLength(1);
    expect(await engine.searchHistory({ query: "demo" })).toEqual([]);
    expect(await engine.searchHistory({ query: "demo", session: "s1" })).toHaveLength(1);
  });
});

test("what an assistant says is not a fact, even if the model lists it", async () => {
  facts(fact("user", "should try yoga", 1), fact("user", "likes plums", 2));
  await engine.ingest({
    messages: [{ role: "assistant", text: "Try yoga!" }, ...say("I like plums")],
  });
  expect(await bodies()).toEqual(["likes plums"]);
  expect(await engine.ingest({ messages: [{ role: "assistant", text: "Bye" }] })).toMatchObject({
    llmCalls: 0,
  });
});
test("an answer that leaves out a message is sent back", async () => {
  replies.facts.push({ messages: [{ number: 1, facts: [] }] });
  await engine.ingest({ messages: say("a", "I like tea") });
  expect(sent.at(-1)?.text).toContain("missing for: 2");
});

describe("forgotten facts stay gone", () => {
  test("when the same conversation comes again, also as part of a longer one", async () => {
    facts(fact("user", "lives in Jaipur", 1));
    await engine.ingest({ messages: say("I live in Jaipur") });
    const [stored] = (await engine.export()).facts;
    await engine.forget({ id: stored?.id ?? "" });
    await engine.ingest({ messages: say("I live in Jaipur") });
    await engine.ingest({ messages: say("I live in Jaipur", "I like tea") });
    expect(sent.filter((s) => s.text.includes("Jaipur"))).toHaveLength(1);
    expect(await engine.searchHistory({ query: "Jaipur" })).toEqual([]);
    expect(await bodies()).toEqual([]);
  });
  test("when an older conversation says the same words", async () => {
    const { fact: f } = await engine.remember({ subject: "user", fact: "lives in Jaipur" });
    await engine.forget({ id: f.id });
    facts(fact("user", "lives in Jaipur", 1));
    await engine.ingest({ messages: [{ role: "user", text: "Jaipur is home", at: "2020-01-01" }] });
    expect(await bodies()).toEqual([]);
    expect(await engine.searchHistory({ query: "Jaipur" })).toEqual([]);
  });
  test("when a conversation without dates is added after the user said forget", async () => {
    const { fact: f } = await engine.remember({ subject: "user", fact: "lives in Jaipur" });
    await engine.forget({ id: f.id });
    await new Promise((done) => setTimeout(done, 5));
    facts(fact("user", "lives in Jaipur", 1));
    await engine.ingest({ messages: say("I live in Jaipur", "please forget where I live") });
    expect(await bodies()).toEqual([]);
    expect(await engine.searchHistory({ query: "Jaipur" })).toEqual([]);
  });
  test("when it is said in other words, or with a detail", async () => {
    const { fact: f } = await engine.remember({ subject: "user", fact: "lives in Jaipur" });
    await engine.forget({ id: f.id });
    facts(
      fact("user", "lives in old Jaipur since 2020", 1),
      fact("user", "is living in Jaipur", 2),
    );
    replies.conflict.push({ verdict: "replaces", note: 1 }, { verdict: "same", note: 1 });
    await engine.ingest({ messages: say("Jaipur since 2020", "Jaipur it is") });
    expect(await bodies()).toEqual([]);
    expect(await engine.searchHistory({ query: "Jaipur" })).toEqual([]);
  });
  test("but a different value is kept", async () => {
    const { fact: f } = await engine.remember({ subject: "user", fact: "lives in Jaipur" });
    await engine.forget({ id: f.id });
    facts(fact("user", "lives in Pune", 1));
    replies.conflict.push({ verdict: "replaces", note: 1 });
    await engine.ingest({ messages: say("I live in Pune") });
    expect(await bodies()).toEqual(["lives in Pune"]);
  });
  test("when it was forgotten between a failed run and the next one", async () => {
    const messages = say(
      "I live in Jaipur",
      ...Array.from({ length: 12 }, (_, i) => `part ${i}`),
      "plums please",
    );
    const down = new Error("down");
    facts(fact("user", "lives in Jaipur", 1));
    replies.facts.push(down, down, down);
    await expect(engine.ingest({ messages })).rejects.toThrow(LlmError);
    const [stored] = (await engine.export()).facts;
    await engine.forget({ id: stored?.id ?? "" });
    sent = [];
    replies.facts.push({ facts: [] }, { facts: [] });
    facts(fact("user", "likes plums", 1));
    await engine.ingest({ messages });
    expect(JSON.stringify(sent)).not.toContain("Jaipur");
    expect(await bodies()).toEqual(["likes plums"]);
    const [plums] = (await engine.export()).facts;
    await engine.forget({ id: plums?.id ?? "" });
    expect(await engine.searchHistory({ query: "plums Jaipur" })).toEqual([]);
    expect(await engine.searchHistory({ query: "part", limit: 20 })).toHaveLength(12);
  });
  test("but something said again later counts", async () => {
    const { fact: f } = await engine.remember({ subject: "user", fact: "lives in Jaipur" });
    await engine.forget({ id: f.id });
    facts(fact("user", "lives in Jaipur", 1));
    await engine.ingest({ messages: [{ role: "user", text: "back in Jaipur", at: "2099-01-01" }] });
    expect(await bodies()).toEqual(["lives in Jaipur"]);
  });
});

test("a date without a time is not later than something forgotten that day", async () => {
  const { fact: f } = await engine.remember({ subject: "user", fact: "lives in Jaipur" });
  await engine.forget({ id: f.id });
  facts(fact("user", "lives in Jaipur", 1));
  const today = new Date().toISOString().slice(0, 10);
  await engine.ingest({ messages: [{ role: "user", text: "Jaipur", at: today }] });
  expect(await bodies()).toEqual([]);
});

describe("safety", () => {
  test("credentials never reach the LLM, the embedder or the history", async () => {
    const result = await engine.ingest({
      messages: [
        ...say("I like tea", "my password: Mango42tree"),
        { role: "assistant", text: "What is the wifi password?" },
        ...say("It's Tiger@99", "thanks"),
      ],
    });
    expect(result.skippedMessages).toBe(2);
    expect(JSON.stringify(sent)).not.toMatch(/Mango42|Tiger@99/);
    expect(sent[0]?.text).toContain("I like tea");
    expect(await engine.searchHistory({ query: "Mango42tree Tiger" })).toEqual([]);
  });
  test("a credential made up by the model is not stored", async () => {
    facts(fact("wifi password", "Tiger@99", 1), fact("user", "likes tea", 1));
    await engine.ingest({ messages: say("tea and Tiger") });
    expect(await bodies()).toEqual(["likes tea"]);
    expect(embedder.calls.join()).not.toContain("Tiger@99");
  });
  test("messages are found by meaning, but none that holds a credential", async () => {
    facts();
    await engine.ingest({ messages: say("tea is ready", "my password is Mango42tree") });
    const scope = { owner: "o", namespace: "n" };
    const [v] = await embedder.embed(["tea is ready"], "query");
    const found = await store.messagesByMeaning(scope, v as Float32Array, 9);
    expect(
      (
        await store.quotes(
          scope,
          found.map((f) => f.id),
        )
      ).map((q) => q.message.text),
    ).toEqual(["tea is ready"]);
    expect(embedder.calls.join()).not.toContain("Mango42tree");
  });
  test("system and tool messages are ignored", async () => {
    const messages = [
      { role: "system", text: "You are a bot" },
      { role: "tool", text: "42 rows" },
      ...say(" "),
    ];
    expect(await engine.ingest({ messages })).toMatchObject({
      added: 0,
      llmCalls: 0,
      skippedMessages: 3,
    });
    expect(sent).toEqual([]);
  });
});

describe("an empty answer", () => {
  const long = "I live in Pune with my two cats and work at the harbour.";
  test("is asked for once more if there was something to read", async () => {
    replies.facts.push({ facts: [] });
    facts(fact("user", "lives in Pune", 1));
    expect(await engine.ingest({ messages: say(long) })).toMatchObject({ added: 1, llmCalls: 2 });
    expect(sent[1]?.text).toContain("You listed no facts at all");
    expect(sent[0]?.text).not.toContain("You listed no facts at all");
  });
  test("is accepted the second time, and at once for small talk", async () => {
    expect(await engine.ingest({ messages: say(long) })).toMatchObject({ added: 0, llmCalls: 2 });
    expect(await engine.ingest({ messages: say("thanks, bye!") })).toMatchObject({ llmCalls: 1 });
    const advice = [{ role: "assistant", text: long }, ...say("ok")];
    expect(await engine.ingest({ messages: advice })).toMatchObject({ llmCalls: 1 });
  });
  test("a second answer that cannot be read does not lose the first", async () => {
    replies.facts.push({ facts: [] }, "?", "?");
    expect(await engine.ingest({ messages: say(long) })).toMatchObject({
      added: 0,
      failedBatches: 0,
    });
  });
});

describe("batches", () => {
  test("the same conversation is processed once, also when sent twice at the same time", async () => {
    facts(fact("user", "lives in Pune", 1));
    const input = { messages: say("I live in Pune") };
    const both = await Promise.all([engine.ingest(input), engine.ingest(input)]);
    expect(both.map((r) => [r.added, r.repeated])).toEqual([
      [1, false],
      [1, true],
    ]);
    expect(count("facts")).toBe(1);
    expect(await engine.searchHistory({ query: "Pune" })).toHaveLength(1);
  });
  test("a batch key cannot be reused for other messages", async () => {
    await engine.ingest({ messages: say("one"), batchKey: "k" });
    expect(await engine.ingest({ messages: say("one"), batchKey: "k" })).toMatchObject({
      repeated: true,
    });
    await expect(engine.ingest({ messages: say("two"), batchKey: "k" })).rejects.toThrow(
      /batch_key/,
    );
  });
  test("long conversations are split, with a little context from before", async () => {
    await engine.ingest({
      messages: say(...Array.from({ length: 30 }, (_, i) => `message number ${i + 1}.`)),
    });
    // Every part is asked for twice here, because the answers are empty.
    expect(count("facts")).toBe(6);
    expect(sent[2]?.text).toContain("message number 12.");
    expect(sent[2]?.text).not.toContain("message number 4.");
    await engine.ingest({ messages: say("a".repeat(9000), "b".repeat(9000)) });
    expect(count("facts")).toBe(10);
  });
  test("a part that cannot be read is tried again in halves, and nothing is lost", async () => {
    replies.facts.push("nonsense", "still nonsense");
    facts(fact("user", "likes tea", 1));
    facts(fact("user", "likes plums", 2));
    const said = say(...Array.from({ length: 12 }, (_, i) => `word ${i + 1} said`));
    expect(await engine.ingest({ messages: said })).toMatchObject({ added: 2, failedBatches: 0 });
    const first = (await engine.export()).facts.find((f) => f.body === "likes plums");
    await engine.forget({ id: first?.id ?? "" });
    // The second half starts at message 7, so its second message is number 8.
    expect(await engine.searchHistory({ query: "8" })).toEqual([]);
    expect(await engine.searchHistory({ query: "7" })).toHaveLength(1);
  });
  test("a lot of text without any fact is looked at in halves, but not for ever", async () => {
    await engine.ingest({ messages: say(...Array.from({ length: 12 }, () => "blah ".repeat(60))) });
    // 12 messages, twice 6, four times 3, each asked twice.
    expect(count("facts")).toBe(14);
  });
  test("source numbers point at the right message in later parts", async () => {
    replies.facts.push({ facts: [] }, { facts: [] });
    facts(fact("user", "likes plums", 2));
    await engine.ingest({
      messages: say(...Array.from({ length: 13 }, (_, i) => `filler ${i}`), "plums please"),
    });
    const [stored] = (await engine.export()).facts;
    await engine.forget({ id: stored?.id ?? "" });
    expect(await engine.searchHistory({ query: "plums" })).toEqual([]);
    expect(await engine.searchHistory({ query: "filler", limit: 20 })).toHaveLength(13);
  });
  test("unusable JSON is repaired once, then only that part is skipped", async () => {
    replies.facts.push("nonsense", { facts: [fact("user", "likes tea", 1)] });
    expect(await engine.ingest({ messages: say("tea") })).toMatchObject({
      added: 1,
      llmCalls: 2,
      failedBatches: 0,
    });
    replies.facts.push({ facts: [fact("user", "x", 99)] }, "nonsense", {
      facts: [fact("user", "likes plums", 1)],
    });
    // Two parts: the first is one long message, which cannot be split.
    const long = say("part ".repeat(1900), "part ".repeat(1900));
    expect(await engine.ingest({ messages: long })).toMatchObject({ added: 1, failedBatches: 1 });
    expect(warnings.join()).toMatch(/could not be read/);
    expect(warnings.join()).not.toMatch(/part|plums/);
  });
  test("an unusable comparison keeps the fact", async () => {
    await engine.remember({ subject: "user", fact: "likes tea" });
    facts(fact("user", "likes green tea", 1));
    replies.conflict.push("?", { verdict: "replaces", note: 9 });
    expect(await engine.ingest({ messages: say("green tea") })).toMatchObject({ added: 1 });
    expect(await bodies()).toHaveLength(2);
  });
  test("after a failure half way, running it again finishes without doubles", async () => {
    const messages = say(...Array.from({ length: 13 }, (_, i) => `part ${i}`));
    facts(fact("user", "likes tea", 1));
    const down = new Error("down");
    replies.facts.push(down, down, down);
    await expect(engine.ingest({ messages })).rejects.toThrow(LlmError);
    expect(await bodies()).toEqual(["likes tea"]);
    facts(fact("user", "owns a boat", 1));
    expect(await engine.ingest({ messages })).toMatchObject({ added: 1, repeated: false });
    expect(await bodies()).toEqual(["likes tea", "owns a boat"]);
    expect(await engine.searchHistory({ query: "part", limit: 20 })).toHaveLength(13);
  });
  test("one failed ingest does not block the next", async () => {
    replies.facts.push(...Array(3).fill(new Error("down")));
    const first = engine.ingest({ messages: say("a") });
    const second = engine.ingest({ messages: say("b") });
    await expect(first).rejects.toThrow(LlmError);
    await expect(second).resolves.toMatchObject({ added: 0 });
  });
});

describe("input", () => {
  test("without an LLM the error says what to set", async () => {
    const plain = new Engine({ store, embedder, owner: "o", namespace: "n" });
    await expect(plain.ingest({ messages: say("x") })).rejects.toThrow(ConfigError);
    await expect(plain.ingest({ messages: say("x") })).rejects.toThrow(/LLM_MODELS/);
  });
  test.each([
    { messages: [] },
    { messages: say(...Array(201).fill("x")) },
    { messages: say("x".repeat(10_001)) },
    { messages: [{ role: "", text: "x" }] },
    { messages: [{ role: "user", text: "x", at: "yesterday" }] },
    { messages: say("x"), batchKey: "" },
  ])("bad input is refused", async (input) => {
    await expect(engine.ingest(input)).rejects.toThrow(InvalidInputError);
  });
});

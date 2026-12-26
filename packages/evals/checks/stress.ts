// Stress checks without a real model: several programs on one database, and random use with garbage answers.
// Run: node checks/stress.ts [seconds for each part]
import { spawn } from "node:child_process";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  type Embedder,
  Engine,
  type Fact,
  LlmClient,
  MemlanternError,
  SqliteStore,
} from "@memlantern/core";

const CITIES = ["Pune", "Delhi", "Kochi", "Agra"];
const NAMES = ["Ana", "Ben", "Cy", "Dee", "Eli"];
const SECRET = "Zebra#77x";
const KEPT = "has an address";
const words = (fact: Fact) => `${fact.subject}: ${fact.body}`;
const newFolder = () => mkdtempSync(join(tmpdir(), "stress-"));

function random(seed: number) {
  let state = seed;
  const below = (n: number) => {
    state = (Math.imul(state, 1103515245) + 12345) >>> 0;
    return (state >>> 8) % n;
  };
  return { below, pick: <T>(list: T[]): T => list[below(list.length)] as T };
}

/** The same words always give the same vector. */
const embedder: Embedder = {
  id: "stress",
  dim: 32,
  embed: async (texts) =>
    texts.map((text) => {
      const vector = new Float32Array(32).fill(0.01);
      for (const word of text.toLowerCase().match(/\w+/g) ?? []) {
        const at = [...word].reduce((sum, char) => (sum * 31 + char.charCodeAt(0)) % 32, 7);
        vector[at] = (vector[at] ?? 0) + 1;
      }
      return vector;
    }),
};

const GARBAGE = [
  "",
  "null",
  "{",
  '{"messages":null}',
  '{"messages":[{"number":1000000000,"facts":[]}]}',
  '{"verdict":"replaces","note":0}',
  '{"links":[{"from":1,"to":-1,"label":""}]}',
  '{"messages":[{"number":1,"facts":[{"subject":"\\u0000","fact":"  ","kind":"event"}]}]}',
];

async function open(dir: string, seed: number, garbage: boolean) {
  const { below, pick } = random(seed);
  const sent: string[] = [];
  const answer = (system: string, text: string): object => {
    if (system.includes('"verdict"')) {
      // Often wrong, but it never calls two different statements "the same": nothing could notice that.
      const [fresh, noted] = [...text.matchAll(/(\w+: lives in \w+)/g)].map((match) => match[1]);
      return pick<object>([
        fresh === noted ? { verdict: "same", note: 1 } : { verdict: "independent", note: null },
        { verdict: "replaces", note: 1 },
        { verdict: "independent", note: null },
      ]);
    }
    if (system.includes('"links"')) return { links: [{ from: 1, to: 2, label: "l" }] };
    const lines = [...text.matchAll(/^(\d+)\. .*?"(.*)"$/gm)];
    return {
      messages: lines.map(([, number, said]) => ({
        number: Number(number),
        facts: [...(said ?? "").matchAll(/(\w+) lives in (\w+)/g)].map(([, subject, city]) => ({
          subject,
          fact: `lives in ${city}`,
          kind: "attribute",
        })),
      })),
    };
  };
  const llm = new LlmClient(
    {
      baseUrl: "http://localhost:1/v1",
      apiKey: undefined,
      models: ["m"],
      rpm: null,
      maxRequestsPerDay: null,
      maxUsd: 0,
      stateDir: join(dir, `llm-${seed}`),
      timeoutMs: 1000,
    },
    {
      sleep: async () => undefined,
      fetch: async (_, init) => {
        const { messages } = JSON.parse(String(init.body)) as { messages: { content: string }[] };
        sent.push(JSON.stringify(messages));
        if (garbage && below(6) === 0) return new Response("x", { status: 500 });
        const content =
          garbage && below(4) === 0
            ? pick(GARBAGE)
            : JSON.stringify(answer(messages[0]?.content ?? "", messages[1]?.content ?? ""));
        return Response.json({ choices: [{ finish_reason: "stop", message: { content } }] });
      },
    },
  );
  const store = new SqliteStore(join(dir, "memory.db"));
  await store.open({ embedModel: embedder.id, embedDim: embedder.dim });
  const engine = new Engine({
    store,
    embedder,
    llm,
    owner: "o",
    namespace: "n",
    compareMin: 0.3,
    onClose: () => llm.close(),
  });
  return { engine, sent, below, pick };
}

/** Another program: waits for the given moment, then opens the database and learns the same things as others. */
async function child(dir: string, seed: number, start: number): Promise<void> {
  while (Date.now() < start);
  const { engine } = await open(dir, seed, false);
  for (let i = 0; i < 25; i++) {
    const text = `p${i} lives in ${CITIES[i % CITIES.length]}`;
    await engine.ingest({ messages: [{ role: "user", text }] });
  }
  await engine.close();
}

async function programs(ms: number): Promise<boolean> {
  const end = Date.now() + ms;
  let rounds = 0;
  let bad = 0;
  while (Date.now() < end) {
    rounds++;
    const dir = newFolder();
    const start = String(Date.now() + 250);
    const errors = await Promise.all(
      [1, 2, 3, 4].map(
        (n) =>
          new Promise<string>((done) => {
            const args = [
              "--no-warnings",
              import.meta.filename,
              "child",
              dir,
              String(n * rounds),
              start,
            ];
            const program = spawn(process.execPath, args);
            let text = "";
            program.stderr.on("data", (chunk) => {
              text += chunk;
            });
            program.on("close", (code) => done(code === 0 ? "" : text.slice(0, 300)));
          }),
      ),
    );
    const { engine } = await open(dir, 99, false);
    const current = (await engine.export()).facts
      .filter((fact) => fact.state === "current")
      .map(words);
    await engine.close();
    const doubles = current.length - new Set(current).size;
    if (doubles > 0 || errors.some(Boolean)) {
      bad++;
      console.log("round", rounds, "doubles", doubles, errors.filter(Boolean));
    }
  }
  console.log(
    bad ? "FAIL" : "ok  ",
    `4 programs create one database and learn at once: ${rounds} rounds, bad ${bad}`,
  );
  return bad === 0;
}

async function randomUse(ms: number, seed: number): Promise<boolean> {
  const { engine, sent, below, pick } = await open(newFolder(), seed, true);
  const forgotten = new Set<string>();
  /** When it was last forgotten. What somebody says again after that is new. */
  const goneAt = new Map<string, string>();
  const problems: string[] = [];
  let steps = 0;
  let refused = 0;
  let shown = 0;
  let parts = 0;
  const end = Date.now() + ms;
  while (Date.now() < end && steps < 2500 && problems.length === 0) {
    steps++;
    // Lets the other checks in this process have their turn.
    await new Promise((resolve) => setImmediate(resolve));
    try {
      const { facts } = await engine.export();
      if (below(5) === 0 && facts.length > 0) {
        const target = pick(facts);
        const byId = new Map(facts.map((fact) => [fact.id, fact]));
        // Sometimes only a part goes. The rest is the same for everyone, so that it often exists already.
        const part = target.state === "current" && target.body !== KEPT && below(3) === 0;
        const { kept } = await engine.forget({ id: target.id, ...(part ? { keep: KEPT } : {}) });
        if (
          part &&
          (kept?.body !== KEPT || kept.subject.toLowerCase() !== target.subject.toLowerCase())
        )
          problems.push(`the rest of "${words(target)}" was not kept`);
        if (part) parts++;
        for (let fact: Fact | undefined = target; fact; fact = byId.get(fact.replaces ?? "")) {
          forgotten.add(words(fact));
          goneAt.set(words(fact), new Date().toISOString());
        }
        // The same words can also be stored separately. That fact was not forgotten.
        for (const fact of (await engine.export()).facts) {
          if (fact.state === "current") forgotten.delete(words(fact));
        }
      } else {
        const messages = Array.from({ length: 1 + below(16) }, () => ({
          role: pick(["user", "user", "Mina", "assistant", "tool"]),
          text: pick([
            `${pick(NAMES)} lives in ${pick(CITIES)}`,
            `${pick(NAMES)} lives in ${pick(CITIES)}, ${pick(NAMES)} lives in ${pick(CITIES)}`,
            "hello",
            "",
            `password: ${SECRET}`,
            `ok ${below(99)}`,
          ]),
        }));
        await engine.ingest({ messages });
      }
    } catch (error) {
      if (error instanceof MemlanternError) refused++;
      else problems.push(`unexpected error: ${error}`);
    }
    const current = (await engine.export()).facts
      .filter((fact) => fact.state === "current")
      .map(words);
    if (new Set(current).size !== current.length) problems.push("a fact is stored twice");
    const back = current.filter((text) => forgotten.has(text));
    if (back.length > 0) problems.push(`forgotten facts are back: ${back}`);

    // The words a fact was learned from must not bring back something else that is gone.
    const replaced = (await engine.export()).facts.filter((fact) => fact.state === "replaced");
    const outdated = new Set(replaced.map(words).filter((text) => !current.includes(text)));
    for (const includeReplaced of [false, true]) {
      const search = { query: pick(NAMES), limit: 20, includeReplaced };
      const found = (await engine.recall(search)).flatMap(({ heard }) => heard ?? []);
      const quoted = (await engine.quotes(search)).flatMap(({ message, reply }) => [
        message,
        ...(reply ? [reply] : []),
      ]);
      for (const { text, at } of [...found, ...quoted]) {
        for (const [, who, city] of text.matchAll(/(\w+) lives in (\w+)/g)) {
          shown++;
          const said = `${who}: lives in ${city}`;
          const fromFact = found.some((words) => words.text === text);
          if (forgotten.has(said) && (fromFact || at <= (goneAt.get(said) ?? "")))
            problems.push(`forgotten words are shown: ${said}`);
          // A quote is dated and may repeat what was true then. Next to a fact it would look like the truth.
          if (!includeReplaced && fromFact && outdated.has(said))
            problems.push(`outdated words: ${said}`);
        }
      }
    }
  }
  if (sent.join().includes(SECRET)) problems.push("a password was sent to the model");
  await engine.close();
  console.log(
    problems.length > 0 ? "FAIL" : "ok  ",
    `random use, seed ${seed}: ${steps} steps, ${forgotten.size} forgotten, ${parts} times only a part, ${refused} clean errors, ${shown} original words checked`,
    ...problems,
  );
  return problems.length === 0;
}

if (process.argv[2] === "child") {
  const [dir, seed, start] = process.argv.slice(3) as [string, string, string];
  await child(dir, Number(seed), Number(start));
} else {
  const ms = Number(process.argv[2] ?? 30) * 1000;
  const seed = Date.now() % 100_000;
  const results = await Promise.all([programs(ms), randomUse(ms, 5), randomUse(ms, seed)]);
  console.log(results.every(Boolean) ? "STRESS PASS" : "STRESS FAIL");
}

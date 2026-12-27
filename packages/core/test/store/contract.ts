import { afterEach, beforeEach, describe, expect, test } from "vitest";
import { EmbedderMismatchError, FactNotFoundError, FactReplacedError } from "../../src/errors.ts";
import type { NewFact, Store } from "../../src/store/types.ts";
import type { Fact, Scope } from "../../src/types.ts";
import { fakeEmbedder } from "../fakes.ts";

const embedder = fakeEmbedder();
export const META = { embedModel: embedder.id, embedDim: embedder.dim };
const vec = async (text: string) => (await embedder.embed([text], "document"))[0] as Float32Array;

/** Every store must pass this suite. `make` opens the same storage each time within one test. */
export function storeContract(
  name: string,
  make: () => Store,
  clean: () => void | Promise<void>,
): void {
  describe(`store contract: ${name}`, () => {
    let store: Store;
    const mina: Scope = { owner: "mina", namespace: "home" };
    beforeEach(async () => {
      store = make();
      await store.open(META);
    });
    afterEach(async () => {
      await store.close();
      await clean();
    });

    const fact = (subject: string, body: string, extra: Partial<NewFact> = {}): NewFact => ({
      subject,
      body,
      kind: "attribute",
      origin: "stated",
      ...extra,
    });
    const add = async (scope: Scope, subject: string, body: string, extra: Partial<NewFact> = {}) =>
      store.addFact(scope, fact(subject, body, extra), await vec(`${subject} ${body}`));
    const replace = async (scope: Scope, old: Fact, body: string) =>
      store.replaceFact(
        scope,
        old.id,
        fact(old.subject, body),
        await vec(`${old.subject} ${body}`),
      );
    const near = async (scope: Scope, q: string, n = 5, opts = {}) =>
      (await store.nearest(scope, await vec(q), n, opts)).map((r) => r.id);
    const words = async (scope: Scope, q: string, n = 5, opts = {}) =>
      (await store.keyword(scope, q, n, opts)).map((r) => r.id);

    describe("the words a fact was learned from", () => {
      const say = (scope: Scope, key: string, ...texts: [string, string][]) =>
        store.addMessages(
          scope,
          texts.map(([text, at]) => ({ role: "user", text, at: `${at}T00:00:00.000Z` })),
          key,
        );
      const id = (list: { id: string }[], i: number) => (list[i] as { id: string }).id;
      const heard = async (scope: Scope, f: Fact, opts = {}) =>
        (await store.heard(scope, [f.id], opts))[f.id]?.text;

      test("are the newest ones, and only for facts that have some", async () => {
        const m = await say(mina, "b", ["tea again", "2026-03-01"], ["I like tea", "2026-01-01"]);
        const tea = await add(mina, "user", "likes tea", { sources: [id(m, 0), id(m, 1)] });
        const told = await add(mina, "user", "likes plums");
        expect(await store.heard(mina, [tea.id, told.id, "nope"])).toEqual({
          [tea.id]: expect.objectContaining({ text: "tea again", role: "user" }),
        });
        expect(await store.heard(mina, [])).toEqual({});
      });

      test("are left out when they also say something outdated", async () => {
        const m = await say(mina, "b", ["I live in Jaipur and bake bread", "2026-01-01"]);
        const city = await add(mina, "user", "lives in Jaipur", { sources: [id(m, 0)] });
        const bread = await add(mina, "user", "bakes bread", { sources: [id(m, 0)] });
        expect(await heard(mina, bread)).toContain("bread");
        await replace(mina, city, "lives in Pune");
        expect(await heard(mina, bread)).toBeUndefined();
        expect(await heard(mina, bread, { includeReplaced: true })).toContain("Jaipur");
        expect(await heard(mina, city, { includeReplaced: true })).toContain("Jaipur");
      });

      test("are not taken from an older message instead, which may say what was true before", async () => {
        const m = await say(
          mina,
          "b",
          ["I bake bread", "2026-01-01"],
          ["Jaipur is home, and I bake", "2026-02-01"],
        );
        const city = await add(mina, "user", "lives in Jaipur", { sources: [id(m, 1)] });
        const bread = await add(mina, "user", "bakes", { sources: [id(m, 0), id(m, 1)] });
        await replace(mina, city, "lives in Pune");
        expect(await heard(mina, bread)).toBeUndefined();
      });

      test("are left out when a later message brought the better version", async () => {
        const m = await say(
          mina,
          "b",
          ["Jaipur, and I bake", "2026-01-01"],
          ["Pune", "2026-02-01"],
        );
        const city = await add(mina, "user", "lives in Jaipur", { sources: [id(m, 0)] });
        const bakes = await add(mina, "user", "bakes", { sources: [id(m, 0)] });
        const pune = fact("user", "lives in Pune", { sources: [id(m, 1)] });
        await store.replaceFact(mina, city.id, pune, await vec("pune"));
        expect(await heard(mina, bakes)).toBeUndefined();
      });

      test("never come back after something in them was forgotten", async () => {
        const m = await say(mina, "b", ["I sing and I bake", "2026-01-01"]);
        const sing = await add(mina, "user", "sings", { sources: [id(m, 0)] });
        const bake = await add(mina, "user", "bakes", { sources: [id(m, 0)] });
        await store.forgetFact(mina, sing.id, "asked");
        for (const opts of [{}, { includeReplaced: true }])
          expect(await heard(mina, bake, opts)).toBeUndefined();
      });

      test("stay within their owner, namespace and session", async () => {
        const inside = { ...mina, session: "s1" };
        const m = await say(inside, "b", ["just for now: tea", "2026-01-01"]);
        const open = await add(mina, "user", "likes tea", { sources: [id(m, 0)] });
        expect(await heard(mina, open)).toBeUndefined();
        expect(await heard(inside, open)).toContain("tea");
        for (const other of [
          { owner: "tom", namespace: "home" },
          { owner: "mina", namespace: "work" },
        ])
          expect(await store.heard(other, [open.id])).toEqual({});
      });
    });

    describe("quotes from conversations", () => {
      const say = async (scope: Scope, key: string, ...texts: string[]) => {
        const said = texts.map((text, i) => ({
          role: i % 2 ? "Tom" : "Mina",
          text,
          at: "2026-01-01T00:00:00.000Z",
        }));
        const ids = (await store.addMessages(scope, said, key)).map((m) => m.id);
        await store.indexMessages(scope, ids, await Promise.all(texts.map(vec)));
        return ids;
      };
      const quotes = async (scope: Scope, query: string, opts = {}) =>
        (
          await store.quotes(
            scope,
            (await store.messagesByWords(scope, query, 5, opts)).map((found) => found.id),
            opts,
          )
        ).map((q) => [q.message.text, q.reply?.text]);
      /** All that can be found by meaning. */
      const meant = async (scope: Scope, query: string, opts = {}) => {
        const found = await store.messagesByMeaning(scope, await vec(query), 9, opts);
        return (
          await store.quotes(
            scope,
            found.map(({ id }) => id),
            opts,
          )
        ).map((q) => q.message.text);
      };

      test("come with the message after them, which often holds the answer", async () => {
        await say(mina, "a", "How long have you been surfing?", "Five years!", "Wow");
        await say(mina, "b", "The kettle is on");
        expect(await quotes(mina, "surfing")).toEqual([
          ["How long have you been surfing?", "Five years!"],
        ]);
        expect(await quotes(mina, "kettle")).toEqual([["The kettle is on", undefined]]);
        expect(await quotes(mina, "?")).toEqual([]);
      });

      test("asked for twice come once", async () => {
        const [tea] = await say(mina, "a", "tea");
        expect(await store.quotes(mina, [tea as string, tea as string])).toHaveLength(1);
      });

      test("are found by meaning, the closest first, also when indexed twice or not at all", async () => {
        const ids = await say(mina, "a", "green tea with milk", "a red boat", "green tea");
        await store.indexMessages(
          mina,
          [...ids, "nope"],
          await Promise.all(["x", "x", "x", "x"].map(vec)),
        );
        await store.addMessages(mina, [{ role: "user", text: "green tea again" }], "b");
        expect(await meant(mina, "green tea")).toEqual([
          "green tea",
          "green tea with milk",
          "a red boat",
        ]);
        const [best] = await store.messagesByMeaning(mina, await vec("green tea"), 1);
        expect(best?.score).toBeCloseTo(1);
      });

      test("do not bring back what is outdated, unless it is asked for", async () => {
        const [home, , tea] = await say(
          mina,
          "a",
          "I live in Jaipur",
          "Nice",
          "Tea?",
          "In Jaipur?",
        );
        const city = await add(mina, "user", "lives in Jaipur", { sources: [home as string] });
        await add(mina, "user", "likes tea", { sources: [tea as string] });
        await replace(mina, city, "lives in Pune");
        expect(await quotes(mina, "live")).toEqual([]);
        expect(await meant(mina, "I live in Jaipur")).not.toContain("I live in Jaipur");
        expect(await meant(mina, "live", { includeReplaced: true })).toContain("I live in Jaipur");
        expect(await quotes(mina, "live", { includeReplaced: true })).toEqual([
          ["I live in Jaipur", "Nice"],
        ]);
        expect(await quotes(mina, "tea")).toEqual([["Tea?", "In Jaipur?"]]);
      });

      test("never mention something forgotten, also not in other messages or after a purge", async () => {
        const [home] = await say(mina, "a", "I live in Jaipur", "Nice");
        await say(mina, "b", "Still in Jaipur, with tea", "Good", "Tea is ready", "Jaipur tea?");
        const city = await add(mina, "user", "lives in Jaipur", { sources: [home as string] });
        await add(mina, "user", "likes tea");
        await store.forgetFact(mina, city.id, "asked");
        const left = async () => {
          expect((await meant(mina, "Jaipur", { includeReplaced: true })).sort()).toEqual([
            "Good",
            "Nice",
            "Tea is ready",
          ]);
          expect(await quotes(mina, "Jaipur", { includeReplaced: true })).toEqual([]);
          expect(await quotes(mina, "tea", { includeReplaced: true })).toEqual([
            ["Tea is ready", undefined],
          ]);
        };
        await left();
        await store.purge(mina);
        await left();
        expect(await store.searchMessages(mina, "Jaipur", 5)).toHaveLength(2);
      });

      test("still mention words that another fact uses, also the part that was kept", async () => {
        await say(mina, "a", "My bakery in Kochi", "Great");
        const both = await add(mina, "user", "has a bakery in Kochi and a debt");
        await store.forgetPart(
          mina,
          both.id,
          "asked",
          "has a bakery in Kochi",
          await vec("bakery"),
        );
        expect(await quotes(mina, "Kochi")).toEqual([["My bakery in Kochi", "Great"]]);
      });

      test("never repeat something forgotten, even if other facts use each of its words", async () => {
        await say(mina, "a", "Eli lives in Kochi", "She is living in Kochi!", "Tom lives in Pune");
        await add(mina, "Eli", "likes tea");
        await add(mina, "Tom", "lives in Pune");
        await add(mina, "Ann", "was born in Kochi");
        const home = await add(mina, "Eli", "lives in Kochi");
        await store.forgetFact(mina, home.id, "asked");
        expect(await quotes(mina, "Kochi Eli")).toEqual([]);
        expect(await quotes(mina, "Pune")).toEqual([["Tom lives in Pune", undefined]]);
      });

      test("something said again later is new", async () => {
        const city = await add(mina, "user", "lives in Jaipur");
        await store.forgetFact(mina, city.id, "asked");
        await say(mina, "later", "Back in Jaipur");
        expect(await quotes(mina, "Jaipur")).toEqual([["Back in Jaipur", undefined]]);
      });

      test("stay within their owner, namespace and session", async () => {
        const inside = { ...mina, session: "s1" };
        await say(inside, "a", "tea for now", "yes");
        expect(await quotes(mina, "tea")).toEqual([]);
        expect(await quotes(inside, "tea")).toHaveLength(1);
        expect(await meant(mina, "tea")).toEqual([]);
        expect(await meant(inside, "tea")).toHaveLength(2);
        for (const other of [
          { owner: "tom", namespace: "home" },
          { owner: "mina", namespace: "work" },
        ]) {
          expect(await quotes(other, "tea")).toEqual([]);
          expect(await meant(other, "tea")).toEqual([]);
          const same = await add(other, "user", "likes tea");
          await store.forgetFact(other, same.id, "asked");
        }
        expect(await quotes(inside, "tea")).toHaveLength(1);
      });
    });

    test("the closest vectors come first, whatever the order of storing", async () => {
      const far = await add(mina, "user", "keeps bees near the lake");
      const middle = await add(mina, "user", "drinks tea near the lake");
      const best = await add(mina, "user", "drinks green tea");
      expect(await near(mina, "user drinks green tea", 3)).toEqual([best.id, middle.id, far.id]);
      expect(await near(mina, "user drinks green tea", 1)).toEqual([best.id]);
      const [first] = await store.nearest(mina, await vec("user drinks green tea"), 1);
      expect(first?.score).toBeCloseTo(1);
    });

    test("words are found in other forms, and a word with a hyphen only in its order", async () => {
      const bakery = await add(mina, "Leela", "runs two bakeries");
      const ticket = await add(mina, "ticket", "has number ZX-4417");
      await add(mina, "ticket", "has number 4417, not ZX");
      expect(await words(mina, "running a bakery")).toEqual([bakery.id]);
      expect(await words(mina, "ZX-4417")).toEqual([ticket.id]);
      expect(await words(mina, "zx-4417")).toEqual([ticket.id]);
    });

    test("a rare word counts more than one that is everywhere", async () => {
      for (let i = 0; i < 9; i++) await add(mina, "tea", `sort number ${i}`);
      const rare = await add(mina, "saffron", "sort number 9");
      await add(mina, "spices", "sort number 10");
      expect((await words(mina, "tea saffron", 3))[0]).toBe(rare.id);
    });

    test("messages stored as hidden stay hidden, and keep their place", async () => {
      const list = ["tea one", "tea two", "tea three"].map((text) => ({ role: "user", text }));
      const saved = await store.addMessages(mina, list, "h", [false, true, false]);
      expect(saved.map((m) => m.text)).toEqual(["tea one", "tea two", "tea three"]);
      const found = await store.searchMessages(mina, "tea", 5);
      expect(found.map((m) => m.text).sort()).toEqual(["tea one", "tea three"]);
    });

    test("every lookup stays fast with facts from many conversations", async () => {
      const count = 1500;
      const said = Array.from({ length: count }, (_, i) => ({
        role: "user",
        text: `I like thing ${i} in place ${i % 7}`,
      }));
      const saved: string[] = [];
      for (let i = 0; i < count; i += 100)
        for (const m of await store.addMessages(mina, said.slice(i, i + 100), `b${i}`))
          saved.push(m.id);
      const v = await vec("the same for all");
      await store.indexMessages(
        mina,
        saved,
        saved.map(() => v),
      );
      const ids: string[] = [];
      for (const [i, id] of saved.entries()) {
        const body = `likes thing ${i} in place ${i % 7}`;
        ids.push((await store.addFact(mina, fact("user", body, { sources: [id] }), v)).id);
      }
      const links = ids.slice(1).map((to, i) => ({ from: ids[i] as string, to, label: "next" }));
      expect(await store.addLinks(mina, links)).toBe(count - 1);
      const some = ids.slice(700, 720);
      expect(Object.keys(await store.heard(mina, some))).toHaveLength(20);

      const lookups: Record<string, () => Promise<unknown>> = {
        nearest: () => store.nearest(mina, v, 50),
        keyword: () => store.keyword(mina, "which thing in place 3", 50),
        searchMessages: () => store.searchMessages(mina, "which thing in place 3", 10),
        messagesByWords: () => store.messagesByWords(mina, "which thing in place 3", 50),
        messagesByMeaning: () => store.messagesByMeaning(mina, v, 50),
        quotes: () => store.quotes(mina, saved.slice(700, 740)),
        linked: () => store.linked(mina, some.slice(0, 5), 50),
        facts: () => store.facts(mina, some),
        heard: () => store.heard(mina, some),
        saidAt: () => store.saidAt(mina, some),
        findSame: () => store.findSame(mina, "user", "likes thing 9 in place 2"),
        findForgotten: () => store.findForgotten(mina, "user", "likes nothing"),
        hidden: () => store.hidden(mina, said.slice(0, 20)),
      };
      const slow: string[] = [];
      for (const [name, look] of Object.entries(lookups)) {
        // The best of five: a busy computer slows down some of them, a bad query all of them.
        let ms = Number.POSITIVE_INFINITY;
        for (let i = 0; i < 5; i++) {
          const started = performance.now();
          await look();
          ms = Math.min(ms, performance.now() - started);
        }
        if (ms > 150) slow.push(`${name} ${Math.round(ms)} ms`);
      }
      expect(slow).toEqual([]);
    }, 30_000);

    test("a stored fact is found by vector and by keyword", async () => {
      const a = await add(mina, "Leela", "runs a bakery in Kochi");
      await add(mina, "printer", "needs toner");
      expect(a).toMatchObject({
        subject: "Leela",
        state: "current",
        replaces: null,
        session: null,
      });
      expect((await near(mina, "Leela bakery Kochi"))[0]).toBe(a.id);
      expect(await words(mina, "bakery")).toEqual([a.id]);
      expect(
        (await store.nearest(mina, await vec("Leela runs a bakery in Kochi"), 1))[0]?.score,
      ).toBeCloseTo(1, 4);
    });

    test("keyword search takes any text as plain words", async () => {
      const a = await add(mina, "order", 'reference ZX-4417 "blue" (large)');
      expect(await words(mina, "ZX-4417")).toEqual([a.id]);
      expect(await words(mina, 'NOT "blue" AND (large* OR NEAR/2 col:x -y ^z')).toEqual([a.id]);
      for (const odd of ['"', "***", "", "   ", "AND", "\u0000", "🙂", "a\u0000b"]) {
        expect(Array.isArray(await words(mina, odd))).toBe(true);
      }
    });

    test("keyword search works in other scripts", async () => {
      const a = await add(mina, "तारा", "पुणे में रहती है");
      await add(mina, "लीला", "कोच्चि में बेकरी चलाती है");
      expect((await words(mina, "पुणे"))[0]).toBe(a.id);
      const b = await add(mina, "cafe", "likes the Café Zoë");
      expect(await words(mina, "zoe")).toEqual([b.id]);
    });

    test("a correction replaces the old fact and keeps it for history", async () => {
      const old = await add(mina, "city", "lives in Jaipur");
      const now = await replace(mina, old, "lives in Pune");
      expect(now.replaces).toBe(old.id);
      expect(await words(mina, "Jaipur")).toEqual([]);
      expect(await near(mina, "city lives in Jaipur")).toEqual([now.id]);
      expect(await words(mina, "Jaipur", 5, { includeReplaced: true })).toEqual([old.id]);
      expect(await near(mina, "city lives in Jaipur", 5, { includeReplaced: true })).toContain(
        old.id,
      );
      const [saved] = await store.facts(mina, [old.id], { includeAll: true });
      expect(saved?.state).toBe("replaced");
    });

    test("correcting an outdated or unknown fact is refused", async () => {
      const old = await add(mina, "city", "lives in Jaipur");
      const now = await replace(mina, old, "lives in Pune");
      await expect(replace(mina, old, "lives in Delhi")).rejects.toThrow(FactReplacedError);
      await expect(replace(mina, old, "lives in Delhi")).rejects.toThrow(now.id);
      await expect(replace(mina, { ...old, id: "nope" }, "x")).rejects.toThrow(FactNotFoundError);
      await store.forgetFact(mina, now.id, "wrong");
      await expect(replace(mina, now, "lives in Delhi")).rejects.toThrow(FactNotFoundError);
      expect(await store.exportAll(mina, { audit: true })).toHaveLength(2);
    });

    test("correcting a fact to words that are already stored joins the two", async () => {
      const old = await add(mina, "city", "lives in Jaipur");
      const known = await add(mina, "city", "lives in Pune");
      const now = await replace(mina, old, "Lives in Pune");
      expect(now).toMatchObject({ id: known.id, replaces: old.id, state: "current" });
      expect(await words(mina, "city")).toEqual([known.id]);
      await store.forgetFact(mina, known.id, "asked");
      expect(await words(mina, "city", 5, { includeReplaced: true })).toEqual([]);
    });

    test("a fact of another session is not joined", async () => {
      const s1 = { ...mina, session: "s1" };
      const own = await add(s1, "pet", "has a cat");
      await add(mina, "pet", "has a dog");
      expect((await replace(s1, own, "has a dog")).session).toBe("s1");
    });

    test("two histories that end in the same words are joined completely", async () => {
      const a = await add(mina, "city", "lives in Agra");
      const b = await replace(mina, a, "lives in Pune");
      const c = await add(mina, "city", "lives in Delhi");
      const d = await replace(mina, c, "lives in Kochi");
      expect((await replace(mina, d, "lives in Pune")).id).toBe(b.id);
      expect(await words(mina, "city")).toEqual([b.id]);
      for (const old of [a, c, d]) await expect(replace(mina, old, "x")).rejects.toThrow(b.id);
      const next = await replace(mina, b, "lives in Goa");
      await store.forgetFact(mina, next.id, "asked");
      expect(await words(mina, "city", 5, { includeReplaced: true })).toEqual([]);
      expect(await store.purge(mina)).toBe(5);
    });

    test("a correction can repeat the same words", async () => {
      const a = await add(mina, "city", "lives in pune");
      const b = await replace(mina, a, "lives in Pune");
      expect(b).toMatchObject({ body: "lives in Pune", replaces: a.id });
      expect(await words(mina, "Pune")).toEqual([b.id]);
    });

    test("a correction that fails half way changes nothing", async () => {
      const old = await add(mina, "city", "lives in Jaipur");
      const wrongSize = new Float32Array(3).fill(1);
      await expect(
        store.replaceFact(mina, old.id, fact("city", "lives in Pune"), wrongSize),
      ).rejects.toThrow();
      const all = await store.exportAll(mina, { audit: true });
      expect(all.map((f) => [f.body, f.state])).toEqual([["lives in Jaipur", "current"]]);
      expect(await words(mina, "Pune", 5, { includeReplaced: true })).toEqual([]);
      expect(await near(mina, "city lives in Jaipur")).toEqual([old.id]);
    });

    test("a correction keeps the session of the old fact", async () => {
      const s1 = { ...mina, session: "s1" };
      const shared = await add(mina, "city", "lives in Jaipur");
      const now = await replace(s1, shared, "lives in Pune");
      expect(now.session).toBeNull();
      expect(await words(mina, "Pune")).toEqual([now.id]);
    });

    test("a forgotten fact never comes back", async () => {
      const a = await add(mina, "city", "lives in Jaipur");
      expect(await store.forgetFact(mina, a.id, "wrong")).toBe(true);
      expect(await store.forgetFact(mina, a.id, "wrong")).toBe(false);
      expect(await store.forgetFact(mina, "nope", "wrong")).toBe(false);
      for (const opts of [{}, { includeReplaced: true }]) {
        expect(await words(mina, "Jaipur", 5, opts)).toEqual([]);
        expect(await near(mina, "city lives in Jaipur", 5, opts)).toEqual([]);
      }
      expect(await store.facts(mina, [a.id])).toEqual([]);
      expect(await store.exportAll(mina)).toEqual([]);
      const [row] = await store.exportAll(mina, { audit: true });
      expect(row).toMatchObject({ state: "forgotten", forgottenWhy: "wrong" });
      expect(row?.forgottenAt).toBeTruthy();
    });

    test("a part is kept only from a current fact of the same owner and namespace", async () => {
      const v1 = await add(mina, "Eli", "sings, lives in Agra");
      const v2 = await replace(mina, v1, "sings, lives in Pune");
      const keep = async (scope: Scope, id: string) =>
        store.forgetPart(scope, id, "asked", "sings", await vec("Eli sings"));
      const other = { owner: "tom", namespace: "home" };
      expect(await store.findFact(other, v2.id)).toBeNull();
      expect(await store.findFact({ ...mina, namespace: "work" }, v2.id)).toBeNull();
      expect(await store.findFact(mina, v1.id)).toMatchObject({ state: "replaced" });
      expect(await keep(other, v2.id)).toBeNull();
      expect(await keep(mina, v1.id)).toBeNull();
      expect(await words(mina, "Pune")).toEqual([v2.id]);
      expect(await keep(mina, v2.id)).toMatchObject({ body: "sings", state: "current" });
      expect(await keep(mina, v2.id)).toBeNull();
      expect(await words(mina, "sings", 5, { includeReplaced: true })).toHaveLength(1);
    });

    test("forgetting also reaches outdated copies with the same words, but not current ones elsewhere", async () => {
      for (const why of ["asked", "wrong"] as const) {
        const scope = { owner: "mina", namespace: why };
        const [m] = await store.addMessages(scope, [{ role: "user", text: "Agra it is" }], "b");
        const first = await add(scope, "Eli", "lives in Agra", { sources: [m?.id ?? ""] });
        await replace(scope, first, "lives in Pune");
        const again = await add(scope, "eli", "Lives in Agra");
        const today = await add({ ...scope, session: "s1" }, "Eli", "lives in Agra");
        await store.forgetFact(scope, again.id, why);
        expect(await words(scope, "Agra", 5, { includeReplaced: true })).toEqual([]);
        expect(await store.searchMessages(scope, "Agra", 5)).toEqual([]);
        expect(await words({ ...scope, session: "s1" }, "Agra")).toEqual([today.id]);
        expect(await words(scope, "Pune")).toHaveLength(1);
      }
    });

    test("forgetting on request also forgets earlier versions; a wrong fact does not revive them", async () => {
      const v1 = await add(mina, "city", "lives in Jaipur");
      const v2 = await replace(mina, v1, "lives in Pune");
      const v3 = await replace(mina, v2, "lives in Delhi");
      await store.forgetFact(mina, v3.id, "asked");
      expect(await words(mina, "city", 5, { includeReplaced: true })).toEqual([]);
      const w1 = await add(mina, "pet", "has a cat");
      const w2 = await replace(mina, w1, "has a dog");
      await store.forgetFact(mina, w2.id, "wrong");
      expect(await words(mina, "pet")).toEqual([]);
      expect(await words(mina, "pet", 5, { includeReplaced: true })).toEqual([w1.id]);
    });

    test("forgetting hides the source messages from history", async () => {
      const [m1, m2] = await store.addMessages(
        mina,
        [
          { role: "user", text: "I live in Jaipur" },
          { role: "user", text: "I have a cat in Jaipur" },
        ],
        "b1",
      );
      const a = await add(mina, "city", "lives in Jaipur", { sources: [m1?.id ?? ""] });
      expect(await store.searchMessages(mina, "Jaipur", 5)).toHaveLength(2);
      await store.forgetFact(mina, a.id, "asked");
      expect((await store.searchMessages(mina, "Jaipur", 5)).map((m) => m.id)).toEqual([m2?.id]);
    });

    test("messages keep the speaker's own date, wherever they are shown", async () => {
      const said = { role: "user", text: "Agra tomorrow", at: "2026-02-01T04:00:00.000Z" };
      const [m] = await store.addMessages(mina, [{ ...said, day: "2026-01-31" }, said], "b1");
      const id = m?.id ?? "";
      const a = await add(mina, "trip", "goes to Agra", { sources: [id] });
      expect(m?.day).toBe("2026-01-31");
      expect((await store.searchMessages(mina, "Agra", 5)).map((x) => x.day)).toEqual([
        "2026-01-31",
        undefined,
      ]);
      expect((await store.heard(mina, [a.id]))[a.id]?.day).toBe("2026-01-31");
      const [quote] = await store.quotes(mina, [id]);
      expect([quote?.message.day, quote?.reply?.day]).toEqual(["2026-01-31", undefined]);
    });

    test("messages of a forgotten fact are recognised when they come again", async () => {
      const at = "2026-01-02T03:04:05.000Z";
      const said = { role: "user", text: "I live in Jaipur", at };
      const [m] = await store.addMessages({ ...mina, session: "s1" }, [said], "b1");
      const a = await add(mina, "city", "lives in Jaipur", { sources: [m?.id ?? ""] });
      expect(await store.hidden(mina, [said])).toEqual([false]);
      await store.forgetFact(mina, a.id, "asked");
      const later = { ...said, at: "2026-05-01T00:00:00.000Z" };
      const { at: _, ...undated } = said;
      const other = { ...said, role: "assistant" };
      expect(await store.hidden(mina, [said, undated, later, other])).toEqual([
        true,
        true,
        false,
        false,
      ]);
    });

    test("forgotten words are found, also in other sessions, but not once stored again", async () => {
      const a = await add(mina, "city", "lives in Jaipur");
      expect(await store.findForgotten(mina, "city", "lives in Jaipur")).toBeNull();
      await store.forgetFact(mina, a.id, "asked");
      expect(await store.findForgotten(mina, "City", "Lives in jaipur")).toMatchObject({
        id: a.id,
      });
      await add(mina, "city", "lives in Jaipur");
      expect(await store.findForgotten(mina, "city", "lives in Jaipur")).toBeNull();
    });

    test("sources can be added later, and are hidden if the fact is already forgotten", async () => {
      const a = await add(mina, "city", "lives in Jaipur");
      const [m1, m2] = await store.addMessages(
        mina,
        [
          { role: "user", text: "Jaipur is home" },
          { role: "user", text: "still in Jaipur" },
        ],
        "b1",
      );
      await store.addSources(mina, a.id, [m1?.id ?? ""]);
      await store.addSources(mina, a.id, [m1?.id ?? ""]);
      await store.forgetFact(mina, a.id, "asked");
      expect((await store.searchMessages(mina, "Jaipur", 5)).map((m) => m.id)).toEqual([m2?.id]);
      await store.addSources(mina, a.id, [m2?.id ?? ""]);
      expect(await store.searchMessages(mina, "Jaipur", 5)).toEqual([]);
    });

    test("saidAt is the newest source, or the time of storing", async () => {
      const said = (at: string) => ({ role: "user", text: "x", at });
      const [m1, m2] = await store.addMessages(
        mina,
        [said("2023-01-01T00:00:00.000Z"), said("2023-05-01T00:00:00.000Z")],
        "b1",
      );
      const a = await add(mina, "a", "b", { sources: [m2?.id ?? "", m1?.id ?? ""] });
      const b = await add(mina, "c", "d");
      expect(await store.saidAt(mina, [a.id, b.id])).toEqual({
        [a.id]: "2023-05-01T00:00:00.000Z",
        [b.id]: b.createdAt,
      });
    });

    test("owners and namespaces are isolated in every operation", async () => {
      const others: Scope[] = [
        { owner: "ravi", namespace: "home" },
        { owner: "mina", namespace: "work" },
        { owner: "min", namespace: "ahome" },
        { owner: 'mina","home', namespace: "x" },
      ];
      const a = await add(mina, "city", "lives in Jaipur");
      const b = await add(mina, "pet", "has a cat");
      await store.addLinks(mina, [{ from: a.id, to: b.id, label: "same person" }]);
      await store.addMessages(mina, [{ role: "user", text: "I live in Jaipur" }], "b1");
      await store.saveBatch(mina, "b1", {
        added: 1,
        replaced: 0,
        links: 0,
        digest: "d",
        prompts: "p",
      });
      const [said] = await store.addMessages(mina, [{ role: "user", text: "old secret" }], "b2");
      const hiddenFact = await add(mina, "old", "secret", { sources: [said?.id ?? ""] });
      await store.forgetFact(mina, hiddenFact.id, "asked");
      for (const other of others) {
        expect(await near(other, "city lives in Jaipur", 5, { includeReplaced: true })).toEqual([]);
        expect(await words(other, "Jaipur", 5, { includeReplaced: true })).toEqual([]);
        expect(await store.linked(other, [a.id], 5)).toEqual([]);
        expect(await store.facts(other, [a.id], { includeAll: true })).toEqual([]);
        expect(await store.searchMessages(other, "Jaipur", 5)).toEqual([]);
        expect(await store.batch(other, "b1")).toBeNull();
        expect(await store.hidden(other, [{ role: "user", text: "old secret" }])).toEqual([false]);
        expect(await store.findForgotten(other, "old", "secret")).toBeNull();
        expect(await store.saidAt(other, [a.id])).toEqual({});
        await store.addSources(other, a.id, [said?.id ?? ""]);
        expect(await store.exportAll(other, { audit: true })).toEqual([]);
        expect(await store.links(other)).toEqual([]);
        expect(await store.forgetFact(other, a.id, "asked")).toBe(false);
        await expect(replace(other, a, "stolen")).rejects.toThrow(FactNotFoundError);
        expect(await store.addLinks(other, [{ from: a.id, to: b.id, label: "x" }])).toBe(0);
        await store.purge(other);
      }
      expect(await words(mina, "Jaipur")).toEqual([a.id]);
      expect(await store.links(mina)).toHaveLength(1);
    });

    test("a busy namespace does not crowd out another", async () => {
      const busy = { owner: "mina", namespace: "busy" };
      for (let i = 0; i < 1000; i++) await add(busy, "city", "lives in Jaipur");
      const a = await add(mina, "town", "Jaipur trip planned");
      for (let i = 0; i < 60; i++) {
        const f = await add(mina, "city", "lives in Jaipur");
        await store.forgetFact(mina, f.id, "wrong");
      }
      expect(await near(mina, "city lives in Jaipur", 5)).toEqual([a.id]);
      expect(await words(mina, "Jaipur", 5)).toEqual([a.id]);
    });

    test("session facts are only visible in their session", async () => {
      const s1 = { ...mina, session: "s1" };
      const s2 = { ...mina, session: "s2" };
      const shared = await add(mina, "city", "lives in Jaipur");
      const own = await add(s1, "city", "visiting Jaipur today");
      expect(own.session).toBe("s1");
      for (const find of [words, near]) {
        expect((await find(s1, "city Jaipur")).sort()).toEqual([shared.id, own.id].sort());
        expect(await find(mina, "city Jaipur")).toEqual([shared.id]);
        expect(await find(s2, "city Jaipur")).toEqual([shared.id]);
      }
      expect(await store.facts(s2, [own.id])).toEqual([]);
      await expect(replace(s2, own, "x")).rejects.toThrow(FactNotFoundError);
      expect(await store.exportAll(mina)).toHaveLength(1);
      expect(await store.exportAll(mina, { audit: true })).toHaveLength(2);
      await store.addMessages(s1, [{ role: "user", text: "secret plan" }], "b1");
      expect(await store.searchMessages(mina, "plan", 5)).toEqual([]);
      expect(await store.searchMessages(s1, "plan", 5)).toHaveLength(1);
    });

    test("links lead to neighbours in both directions, but never to hidden facts", async () => {
      const a = await add(mina, "Leela", "runs a bakery");
      const b = await add(mina, "bakery", "is in Kochi");
      const c = await add({ ...mina, session: "s1" }, "Kochi", "is rainy");
      expect(
        await store.addLinks(mina, [
          { from: a.id, to: b.id, label: "place" },
          { from: a.id, to: b.id, label: "place" },
          { from: a.id, to: a.id, label: "self" },
          { from: a.id, to: "nope", label: "broken" },
        ]),
      ).toBe(1);
      await store.addLinks({ ...mina, session: "s1" }, [
        { from: b.id, to: c.id, label: "weather" },
      ]);
      const hop = async (scope: Scope, id: string) =>
        (await store.linked(scope, [id], 5)).map((r) => r.id);
      expect(await hop(mina, a.id)).toEqual([b.id]);
      expect(await hop(mina, b.id)).toEqual([a.id]);
      expect((await hop({ ...mina, session: "s1" }, b.id)).sort()).toEqual([a.id, c.id].sort());
      expect(await store.links(mina)).toHaveLength(1);
      await store.forgetFact(mina, a.id, "wrong");
      expect(await hop(mina, b.id)).toEqual([]);
      expect(await store.links(mina)).toEqual([]);
    });

    test("batches are remembered per scope", async () => {
      expect(await store.batch(mina, "k")).toBeNull();
      const saved = { added: 2, replaced: 1, links: 3, digest: "abc", prompts: "facts@1" };
      await store.saveBatch(mina, "k", saved);
      expect(await store.batch(mina, "k")).toEqual(saved);
      expect(
        await store.addMessages(mina, [{ role: "user", text: "hello there" }], "k"),
      ).toHaveLength(1);
      expect(
        await store.addMessages(mina, [{ role: "user", text: "hello there" }], "k"),
      ).toHaveLength(1);
      expect(await store.searchMessages(mina, "hello", 5)).toHaveLength(1);
    });

    test("purge deletes forgotten facts and nothing else", async () => {
      const [m] = await store.addMessages(mina, [{ role: "user", text: "I live in Jaipur" }], "b1");
      const gone = await add(mina, "city", "lives in Jaipur", { sources: [m?.id ?? ""] });
      const v1 = await add(mina, "pet", "has a cat");
      const v2 = await replace(mina, v1, "has a dog");
      await store.addLinks(mina, [{ from: gone.id, to: v2.id, label: "x" }]);
      await store.forgetFact(mina, gone.id, "asked");
      await store.forgetFact(mina, v1.id, "asked");
      expect(await store.purge(mina)).toBe(2);
      expect(await store.purge(mina)).toBe(0);
      const left = await store.exportAll(mina, { audit: true });
      expect(left.map((f) => [f.body, f.replaces])).toEqual([["has a dog", null]]);
      expect(await words(mina, "dog")).toEqual([v2.id]);
      expect(await near(mina, "pet has a dog")).toEqual([v2.id]);
    });

    test("data survives closing and reopening", async () => {
      const a = await add(mina, "city", "lives in Pune");
      await store.close();
      store = make();
      await store.open(META);
      expect(await words(mina, "Pune")).toEqual([a.id]);
      expect(await near(mina, "city lives in Pune")).toEqual([a.id]);
    });

    test("another embedding model is refused with advice, and nothing changes", async () => {
      await add(mina, "city", "lives in Pune");
      await store.close();
      for (const meta of [
        { ...META, embedModel: "other" },
        { ...META, embedDim: 8 },
      ]) {
        const wrong = make();
        await expect(wrong.open(meta)).rejects.toThrow(EmbedderMismatchError);
        await expect(wrong.open(meta)).rejects.toThrow(/re-embed/);
        await wrong.close();
      }
      store = make();
      await store.open(META);
      expect(await words(mina, "Pune")).toHaveLength(1);
    });

    test("addFactOnce returns the stored fact when the words are the same", async () => {
      const once = async (scope: Scope, body: string) =>
        store.addFactOnce(scope, fact("city", body), await vec(body));
      const a = await once(mina, "lives in Pune");
      expect(a.duplicate).toBe(false);
      expect(await once(mina, "Lives in  pune")).toMatchObject({
        duplicate: true,
        fact: { id: a.fact.id },
      });
      expect((await once({ ...mina, session: "s1" }, "lives in Pune")).duplicate).toBe(true);
      expect((await once({ owner: "ravi", namespace: "home" }, "lives in Pune")).duplicate).toBe(
        false,
      );
      await store.forgetFact(mina, a.fact.id, "wrong");
      expect((await once({ ...mina, session: "s1" }, "lives in Pune")).duplicate).toBe(false);
      expect((await once(mina, "lives in Pune")).duplicate).toBe(false);
    });

    test("bad vectors are refused", async () => {
      const bad = [
        new Float32Array(3),
        new Float32Array(64),
        new Float32Array(64).fill(Number.NaN),
      ];
      for (const v of bad)
        await expect(store.addFact(mina, fact("a", "b"), v)).rejects.toThrow(/vector/);
      expect(await store.exportAll(mina, { audit: true })).toEqual([]);
    });
  });
}

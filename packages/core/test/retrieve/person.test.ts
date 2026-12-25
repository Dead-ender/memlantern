import { expect, test } from "vitest";
import { Engine } from "../../src/engine.ts";
import { aboutTheUser } from "../../src/retrieve/person.ts";
import { SqliteStore } from "../../src/store/sqlite/store.ts";
import { fakeEmbedder } from "../fakes.ts";

test.each([
  ["Which city do I live in?", "Which city do user live in?"],
  ["What is my job?", "What is user's job?"],
  ["I'm allergic to what?", "user is allergic to what?"],
  ["Did I say I’ve moved?", "Did user say user has moved?"],
  ["tell me about myself", "tell user about user"],
  ["My sister's shop", "user's sister's shop"],
])("%s", (query, rewritten) => expect(aboutTheUser(query)).toBe(rewritten));

test.each([
  "When did World War I end?",
  "Who was Elizabeth I?",
  "Phase I of the project",
  "The I/O error code",
  "user lives in city",
  "Mehmet and Myra in Maine",
  "in room I-204",
  "What did A.I. change?",
  "dove abitano i ragazzi",
  "मेरा घर कहाँ है",
])("stays the same: %s", (query) => expect(aboutTheUser(query)).toBe(query));

test("the vectors and the reranker get the question about the user, as the facts are written", async () => {
  const embedder = fakeEmbedder();
  const store = new SqliteStore(":memory:");
  await store.open({ embedModel: embedder.id, embedDim: embedder.dim });
  const asked: string[] = [];
  const reranker = {
    score: async (query: string, texts: string[]) => {
      asked.push(query);
      return texts.map(() => 1);
    },
  };
  const engine = new Engine({ store, embedder, reranker, owner: "o", namespace: "n" });
  await engine.remember({ subject: "user", fact: "lives in Pune" });
  await engine.remember({ subject: "Halvard", fact: "lives in Modena" });
  const facts = await engine.recall({ query: "Where do I live?" });
  expect(facts).toHaveLength(2);
  expect(embedder.calls.at(-1)).toBe("Where do user live?");
  expect(asked).toEqual(["Where do user live?"]);
  await engine.close();
});

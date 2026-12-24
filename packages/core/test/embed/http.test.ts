import { expect, test } from "vitest";
import { ollamaEmbedder, openAiEmbedder } from "../../src/embed/http.ts";
import { EmbedderError } from "../../src/errors.ts";

const server = (reply: (input: string[]) => Response) => {
  const inputs: string[][] = [];
  const fetch = async (_: string, init: RequestInit) => {
    const { input } = JSON.parse(String(init.body));
    inputs.push(input);
    return reply(input);
  };
  return { fetch, inputs };
};
const options = { model: "nomic-embed-text", url: "http://localhost:1" };

test("ollama: learns the size, adds the search prefixes and splits large batches", async () => {
  const { fetch, inputs } = server((input) =>
    Response.json({ embeddings: input.map(() => [1, 0, 0]) }),
  );
  const embedder = await ollamaEmbedder({ ...options, fetch });
  expect(embedder).toMatchObject({ dim: 3, id: "ollama:nomic-embed-text" });
  await embedder.embed(["city"], "query");
  expect(inputs.at(-1)).toEqual(["search_query: city"]);
  expect(await embedder.embed(Array(130).fill("x"), "document")).toHaveLength(130);
  expect(inputs.slice(-3).map((batch) => batch.length)).toEqual([64, 64, 2]);
});
test("openai: puts vectors back in the order of the texts", async () => {
  const { fetch } = server((input) =>
    Response.json({ data: input.map((_, index) => ({ index, embedding: [index, 1] })).reverse() }),
  );
  const embedder = await openAiEmbedder({ model: "m", url: "http://localhost:1", fetch });
  expect((await embedder.embed(["a", "b"], "query")).map((v) => v[0])).toEqual([0, 1]);
});
test.each([
  ["server error", () => new Response("private text", { status: 500 })],
  ["missing model", () => new Response("", { status: 404 })],
  ["not JSON", () => new Response("<html>")],
  ["too few vectors", () => Response.json({ embeddings: [] })],
  [
    "not reachable",
    () => {
      throw new TypeError("fetch failed");
    },
  ],
])("a clear error: %s", async (_, reply) => {
  const result = ollamaEmbedder({ ...options, fetch: server(reply).fetch });
  await expect(result).rejects.toThrow(EmbedderError);
  await expect(result).rejects.not.toThrow(/private/);
});

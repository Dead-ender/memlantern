import { z } from "zod";
import { EmbedderError } from "../errors.ts";
import { withPrefix } from "./prefix.ts";
import type { Embedder } from "./types.ts";

type Fetch = (url: string, init: RequestInit) => Promise<Response>;
type Options = { model: string; url: string; apiKey?: string | undefined; fetch?: Fetch };

const Vectors = z.array(z.array(z.number()).min(1));
const OllamaReply = z.object({ embeddings: Vectors });
const OpenAiReply = z.object({
  data: z.array(z.object({ index: z.number(), embedding: z.array(z.number()).min(1) })),
});
const BATCH = 64;
const TIMEOUT_MS = 60_000;

async function overHttp(
  { model, url, apiKey, fetch: send = fetch }: Options,
  name: string,
  path: string,
  read: (body: unknown) => number[][],
): Promise<Embedder> {
  const post = async (input: string[]): Promise<number[][]> => {
    let response: Response;
    let body: unknown;
    try {
      response = await send(`${url}${path}`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          ...(apiKey ? { authorization: `Bearer ${apiKey}` } : {}),
        },
        body: JSON.stringify({ model, input }),
        redirect: "error",
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
      body = await response.json().catch(() => undefined);
    } catch {
      throw new EmbedderError(
        `Could not reach the embedding server at ${new URL(url).host}. Is it running?`,
      );
    }
    if (!response.ok) {
      const hint = response.status === 404 ? ` Is the model "${model}" installed there?` : "";
      throw new EmbedderError(`The embedding server answered with HTTP ${response.status}.${hint}`);
    }
    let vectors: number[][];
    try {
      vectors = read(body);
    } catch {
      throw new EmbedderError("The embedding server sent an unusable answer");
    }
    if (vectors.length !== input.length) {
      throw new EmbedderError("The embedding server sent the wrong number of vectors");
    }
    return vectors;
  };
  const embed: Embedder["embed"] = async (texts, kind) => {
    const vectors: Float32Array[] = [];
    for (let i = 0; i < texts.length; i += BATCH) {
      const batch = texts.slice(i, i + BATCH).map((text) => withPrefix(model, text, kind));
      for (const row of await post(batch)) vectors.push(Float32Array.from(row));
    }
    return vectors;
  };
  const [probe] = await embed(["size"], "document");
  return { id: `${name}:${model}`, dim: probe?.length ?? 0, embed };
}

export function ollamaEmbedder(options: Options): Promise<Embedder> {
  return overHttp(options, "ollama", "/api/embed", (body) => OllamaReply.parse(body).embeddings);
}

/** Any server with an OpenAI-style `/embeddings` endpoint. */
export function openAiEmbedder(options: Options): Promise<Embedder> {
  return overHttp(options, "openai", "/embeddings", (body) =>
    OpenAiReply.parse(body)
      .data.sort((a, b) => a.index - b.index)
      .map((item) => item.embedding),
  );
}

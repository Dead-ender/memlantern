import type { Embedder } from "../src/embed/types.ts";

/** Hashed bag of words: the same words always give the same vector, with no model and no network. */
export function fakeEmbedder(dim = 64, id = "fake"): Embedder & { calls: string[] } {
  const calls: string[] = [];
  return {
    id,
    dim,
    calls,
    async embed(texts) {
      calls.push(...texts);
      return texts.map((text) => {
        const vector = new Float32Array(dim);
        for (const word of text.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? ["?"]) {
          let hash = 2166136261;
          for (const char of word) hash = Math.imul(hash ^ (char.codePointAt(0) ?? 0), 16777619);
          vector[(hash >>> 0) % dim] = (vector[(hash >>> 0) % dim] ?? 0) + 1;
        }
        const length = Math.hypot(...vector);
        return vector.map((x) => x / length);
      });
    },
  };
}

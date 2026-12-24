import type { EmbedKind } from "./types.ts";

/** Some models are trained with a short instruction in front of the text and search worse without it. */
export function withPrefix(model: string, text: string, kind: EmbedKind): string {
  if (/nomic-embed-text/i.test(model)) return `search_${kind}: ${text}`;
  if (/bge-(?:small|base|large)-en/i.test(model) && kind === "query") {
    return `Represent this sentence for searching relevant passages: ${text}`;
  }
  return text;
}

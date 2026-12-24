export type EmbedKind = "query" | "document";

export interface Embedder {
  /** Saved in the database. Anything that changes the numbers must change the id. */
  readonly id: string;
  readonly dim: number;
  embed(texts: string[], kind: EmbedKind): Promise<Float32Array[]>;
}

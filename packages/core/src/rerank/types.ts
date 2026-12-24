/** Scores how well each document answers the query. Higher is better; one score per document. */
export interface Reranker {
  score(query: string, documents: string[]): Promise<number[]>;
}

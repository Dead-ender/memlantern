import { loadTransformers } from "../embed/runtime.ts";
import type { Reranker } from "./types.ts";

const MODEL = "Xenova/ms-marco-MiniLM-L-6-v2";

/** How long a search waits for the model to load. The first time, it is downloaded. */
const LOAD_MS = 5_000;

/** Whether most letters are Latin. The model only knows English. */
const readable = (text: string) =>
  (text.match(/\p{Script=Latin}/gu)?.length ?? 0) * 2 >= (text.match(/\p{L}/gu)?.length ?? 0);

const soon = <T>(work: Promise<T>): Promise<T> =>
  new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("The reranker is still loading")), LOAD_MS);
    work.then(resolve, reject).finally(() => clearTimeout(timer));
  });

/** A small model that reads query and document together, on this computer's CPU. */
export function crossEncoder(modelsDir: string): Reranker {
  const load = async () => {
    const { AutoModelForSequenceClassification, AutoTokenizer, env } = await loadTransformers();
    env.cacheDir = modelsDir;
    const [tokenizer, model] = await Promise.all([
      AutoTokenizer.from_pretrained(MODEL),
      AutoModelForSequenceClassification.from_pretrained(MODEL, { dtype: "q8", device: "auto" }),
    ]);
    return { tokenizer, model };
  };
  let loading: ReturnType<typeof load> | undefined;
  return {
    async score(query, documents) {
      if (documents.length === 0) return [];
      if (!readable(query)) return documents.map(() => 0);
      loading ??= load().catch((error) => {
        loading = undefined;
        throw error;
      });
      const { tokenizer, model } = await soon(loading);
      const scores: number[] = [];
      // One by one: together, every text is filled up to the length of the longest, which took up to 70% longer.
      for (const document of documents) {
        const { logits } = await model(tokenizer(query, { text_pair: document, truncation: true }));
        scores.push((logits.tolist() as number[][])[0]?.[0] ?? Number.NaN);
      }
      return scores;
    },
  };
}

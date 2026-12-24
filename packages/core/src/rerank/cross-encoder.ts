import { loadTransformers } from "../embed/runtime.ts";
import type { Reranker } from "./types.ts";

const MODEL = "Xenova/ms-marco-MiniLM-L-6-v2";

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
      loading ??= load().catch((error) => {
        loading = undefined;
        throw error;
      });
      const { tokenizer, model } = await loading;
      const inputs = tokenizer(Array(documents.length).fill(query), {
        text_pair: documents,
        padding: true,
        truncation: true,
      });
      const { logits } = await model(inputs);
      return (logits.tolist() as number[][]).map((row) => row[0] ?? Number.NaN);
    },
  };
}

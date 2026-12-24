import type { FeatureExtractionPipeline } from "@huggingface/transformers";
import { EmbedderError } from "../errors.ts";
import { withPrefix } from "./prefix.ts";
import type { Embedder } from "./types.ts";

const KNOWN_DIMS: Record<string, number> = { "Xenova/bge-small-en-v1.5": 384 };
const BATCH = 32;

/** Embeddings on this computer's CPU. The model is downloaded once, into `modelsDir`. */
export async function localEmbedder(model: string, modelsDir: string): Promise<Embedder> {
  let loading: Promise<FeatureExtractionPipeline> | undefined;
  const load = () => {
    loading ??= (async () => {
      const { env, pipeline } = await import("@huggingface/transformers");
      env.cacheDir = modelsDir;
      return pipeline("feature-extraction", model, { dtype: "q8" });
    })().catch((error) => {
      // Let the next call try again, for example once the network is back.
      loading = undefined;
      throw new EmbedderError(`Could not load the embedding model "${model}"`, { cause: error });
    });
    return loading;
  };
  const embed: Embedder["embed"] = async (texts, kind) => {
    const extract = await load();
    const vectors: Float32Array[] = [];
    for (let i = 0; i < texts.length; i += BATCH) {
      const batch = texts.slice(i, i + BATCH).map((text) => withPrefix(model, text, kind));
      const output = await extract(batch, {
        pooling: /bge-/i.test(model) ? "cls" : "mean",
        normalize: true,
      });
      for (const row of output.tolist() as number[][]) vectors.push(Float32Array.from(row));
    }
    return vectors;
  };
  // Known sizes let the server start without loading the model first.
  const dim = KNOWN_DIMS[model] ?? (await embed(["size"], "document"))[0]?.length ?? 0;
  return { id: `local:${model}:q8`, dim, embed };
}

import { join } from "node:path";
import { fileURLToPath } from "node:url";

export const root = fileURLToPath(new URL("..", import.meta.url));
/** Both can be moved, so that a check does not touch real results. */
export const cacheDir = process.env.EVAL_CACHE_DIR ?? join(root, ".cache");
export const resultsDir = process.env.EVAL_RESULTS_DIR ?? join(root, "results");
export const modelsDir = join(cacheDir, "models");

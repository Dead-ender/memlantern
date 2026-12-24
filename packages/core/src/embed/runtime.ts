import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import type * as Ort from "onnxruntime-web/wasm";

/** Where transformers.js looks for a runtime to use instead of its own. */
const RUNTIME = Symbol.for("onnxruntime");

type Transformers = typeof import("@huggingface/transformers");
let loading: Promise<Transformers> | undefined;

/**
 * Loads transformers.js with the WebAssembly runtime. It is 20 times smaller than the native one, runs on
 * every platform, and is fast enough for short texts.
 */
export function loadTransformers(): Promise<Transformers> {
  loading ??= (async () => {
    const ort = await import("onnxruntime-web/wasm");
    // One thread: more would start workers, which gain little on short texts.
    ort.env.wasm.numThreads = 1;
    // Both are needed: without them, transformers.js downloads the runtime from a public server.
    ort.env.wasm.wasmBinary = await readFile(wasmFile());
    ort.env.wasm.wasmPaths = {};
    (globalThis as Record<symbol, unknown>)[RUNTIME] ??= wrap(ort);
    return import("@huggingface/transformers");
  })();
  return loading;
}

/** Next to this file in the built package, otherwise in node_modules. */
function wasmFile(): URL {
  const name = "ort-wasm-simd-threaded.wasm";
  const beside = new URL(`./${name}`, import.meta.url);
  return existsSync(beside) ? beside : new URL(import.meta.resolve(`onnxruntime-web/${name}`));
}

function wrap(ort: typeof Ort) {
  let queue: Promise<unknown> = Promise.resolve();
  /** The runtime can do only one thing at a time. */
  const inTurn = <T>(work: () => Promise<T>): Promise<T> => {
    const result = queue.then(work);
    queue = result.catch(() => undefined);
    return result;
  };
  const create = async (
    model: string | Uint8Array,
    options?: Ort.InferenceSession.SessionOptions,
  ) => {
    // This build of the runtime cannot read files by itself.
    const bytes = typeof model === "string" ? await readFile(model) : model;
    const session = await inTurn(() => ort.InferenceSession.create(bytes, options));
    const run = session.run.bind(session) as (...args: unknown[]) => ReturnType<typeof session.run>;
    session.run = ((...args: unknown[]) => inTurn(() => run(...args))) as typeof session.run;
    return session;
  };
  return { ...ort, InferenceSession: { create } };
}

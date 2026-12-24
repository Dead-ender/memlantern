import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { crossEncoder, type Embedder, Engine, localEmbedder, SqliteStore } from "@recallkit/core";
import type { Split } from "../../datasets/types.ts";
import { cacheDir, modelsDir } from "../paths.ts";
import type { Context, Job, Suite } from "./types.ts";

const MODEL = "Xenova/bge-small-en-v1.5";
const SIZES: Record<Split, number[]> = { dev: [1_000, 10_000], test: [1_000, 10_000, 50_000] };
const QUERIES = 200;
const RERANKED_QUERIES = 50;
const WRITES = 100;
const COLD_STARTS = 5;

const WHO = [
  "user",
  "Aldous",
  "Birgit",
  "Chidi",
  "Dagny",
  "Emeka",
  "Fenna",
  "Goran",
  "Hespera",
  "Ilmari",
];
const WHAT = [
  "repairs",
  "collects",
  "sells",
  "paints",
  "studies",
  "photographs",
  "teaches about",
  "writes about",
];
const THING = [
  "lanterns",
  "accordions",
  "tide tables",
  "wool carpets",
  "beetles",
  "canal locks",
  "tea sets",
  "sundials",
  "kites",
  "stone bridges",
  "radio dramas",
  "orchids",
];
const WHERE = [
  "Varnholt",
  "Lissmere",
  "Pont-Aubry",
  "Kessock",
  "Tarnava",
  "Ombria",
  "Quillan Bay",
  "Ostrander",
];

/** An invented fact; the number makes every one different. */
export function madeFact(i: number): { subject: string; body: string } {
  const from = (list: string[], step: number) => list[Math.floor(i / step) % list.length] as string;
  return {
    subject: from(WHO, 1),
    body: `${from(WHAT, 10)} ${from(THING, 80)} in ${from(WHERE, 960)}, entry ${i}`,
  };
}

/** Making the vectors is slow and not what is measured, so they are kept. */
async function vectors(embedder: Embedder, count: number): Promise<Float32Array[]> {
  const file = join(cacheDir, `perf-${count}.f32`);
  const { dim } = embedder;
  if (!existsSync(file) || statSync(file).size !== count * dim * 4) {
    const all = new Float32Array(count * dim);
    for (let i = 0; i < count; i += 64) {
      const texts = Array.from({ length: Math.min(64, count - i) }, (_, n) => {
        const { subject, body } = madeFact(i + n);
        return `${subject}: ${body}`;
      });
      for (const [n, vector] of (await embedder.embed(texts, "document")).entries()) {
        all.set(vector, (i + n) * dim);
      }
    }
    mkdirSync(cacheDir, { recursive: true });
    writeFileSync(file, new Uint8Array(all.buffer));
  }
  const bytes = readFileSync(file);
  const all = new Float32Array(
    bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.length),
  );
  return Array.from({ length: count }, (_, i) => all.subarray(i * dim, (i + 1) * dim));
}

/** The value that `share` of the samples do not exceed. */
export function percentile(samples: number[], share: number): number {
  const sorted = [...samples].sort((a, b) => a - b);
  const value = sorted[Math.max(0, Math.ceil(sorted.length * share) - 1)] ?? Number.NaN;
  return Math.round(value * 100) / 100;
}

async function timed(count: number, work: (i: number) => Promise<unknown>): Promise<number[]> {
  const times: number[] = [];
  for (let i = 0; i < count; i++) {
    const started = performance.now();
    await work(i);
    times.push(performance.now() - started);
  }
  return times;
}

function job(size: number, context: Context): Job {
  const cell = (config: string) => ({
    system: "recallkit",
    config,
    item: `${size} facts`,
    category: "sqlite",
    repeat: 1,
  });
  return {
    cells: [cell(""), cell("all+cross-encoder")],
    async work(wanted, emit) {
      const { recallkit } = await import("../systems/recallkit.ts");
      const embedder = await localEmbedder(MODEL, modelsDir);
      const space = context.space({ RECALLKIT_EMBED: "local", RECALLKIT_EMBED_MODEL: MODEL });
      const file = join(space.dir, "memory.db");
      const scope = { owner: "local", namespace: "default" };
      const open = async (reranker?: ReturnType<typeof crossEncoder>) => {
        const store = new SqliteStore(file);
        await store.open({ embedModel: embedder.id, embedDim: embedder.dim });
        return { store, engine: new Engine({ store, embedder, reranker, ...scope }) };
      };
      const { store, engine } = await open();
      for (const [i, vector] of (await vectors(embedder, size)).entries()) {
        await store.addFactOnce(
          scope,
          { ...madeFact(i), kind: "attribute", origin: "stated" },
          vector,
        );
      }
      const query = (i: number) => {
        const { subject, body } = madeFact((i * 7919) % size);
        return `Who ${body.split(",")[0]}? Is it ${subject}?`;
      };
      if (wanted(0)) {
        await engine.recall({ query: "warm up" });
        const warm = await timed(QUERIES, (i) => engine.recall({ query: query(i) }));
        const writes = await timed(WRITES, (i) =>
          engine.remember({ subject: "user", fact: madeFact(size + i).body }),
        );
        await engine.close();
        // What a person waits for after opening an app: start the server, load the model, search.
        const cold = await timed(COLD_STARTS, async (i) => {
          const client = await recallkit.open(space);
          try {
            await recallkit.search?.(client, query(i), { limit: 5 }, context.model);
          } finally {
            await client.close();
          }
        });
        emit(0, {
          scores: {
            recallP50: percentile(warm, 0.5),
            recallP95: percentile(warm, 0.95),
            rememberP50: percentile(writes, 0.5),
            rememberP95: percentile(writes, 0.95),
            coldP50: percentile(cold, 0.5),
            sizeMb: Math.round((statSync(file).size / 1e6) * 10) / 10,
          },
          detail: { queries: QUERIES, writes: WRITES, coldStarts: COLD_STARTS },
        });
      } else await engine.close();
      if (wanted(1)) {
        const { engine: reranking } = await open(crossEncoder(modelsDir));
        try {
          await reranking.recall({ query: "warm up" });
          const warm = await timed(RERANKED_QUERIES, (i) => reranking.recall({ query: query(i) }));
          emit(1, {
            scores: { recallP50: percentile(warm, 0.5), recallP95: percentile(warm, 0.95) },
            detail: { queries: RERANKED_QUERIES },
          });
        } finally {
          await reranking.close();
        }
      }
    },
  };
}

export const suiteD: Suite = {
  id: "d",
  systems: ["recallkit"],
  data: ({ split }) => [MODEL, SIZES[split], QUERIES, RERANKED_QUERIES, WRITES, COLD_STARTS],
  jobs: (context) =>
    context.systems.length > 0 ? SIZES[context.split].map((size) => job(size, context)) : [],
};

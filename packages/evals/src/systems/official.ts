import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { z } from "zod";
import { agenticIngest } from "../ingest/agentic.ts";
import type { Model } from "../model.ts";
import { callTool, mustCall, spawnServer } from "./connect.ts";
import type { Hit, System } from "./types.ts";

const entry = new URL(import.meta.resolve("@modelcontextprotocol/server-memory/package.json"));
const pkg = JSON.parse(readFileSync(entry, "utf8")) as {
  version: string;
  bin: Record<string, string>;
};
const bin = fileURLToPath(new URL(Object.values(pkg.bin)[0] ?? "", entry));

const Graph = z.object({
  entities: z.array(z.object({ name: z.string(), observations: z.array(z.string()) })),
  relations: z.array(z.object({ from: z.string(), to: z.string(), relationType: z.string() })),
});

/** One result for each observation and relation, in the order the server returns them. */
export function graphHits(graph: unknown): Hit[] {
  const { entities, relations } = Graph.parse(graph);
  return [
    ...entities.flatMap((e) => e.observations.map((o) => ({ text: `${e.name}: ${o}` }))),
    ...relations.map((r) => ({ text: `${r.from} ${r.relationType} ${r.to}` })),
  ];
}

/** One result for each entity with all it holds, as the server returns them, then the relations. */
export function entityHits(graph: unknown): Hit[] {
  const { entities, relations } = Graph.parse(graph);
  return [
    ...entities.map((e) => ({ text: `${e.name}: ${e.observations.join("; ")}` })),
    ...relations.map((r) => ({ text: `${r.from} ${r.relationType} ${r.to}` })),
  ];
}

const Words = z.object({ searches: z.array(z.string().min(1)).min(1).max(3) });

/** This server looks for exact text, not for meaning, so the model first turns the question into words. */
async function searchWords(model: Model, query: string): Promise<string[]> {
  const { searches } = await model.json(
    [
      {
        role: "system",
        content:
          'You search a store of notes that finds only notes containing the exact text you type. Turn the question into one to three searches of one word or a short name each, best first. Answer in JSON: {"searches": ["..."]}',
      },
      { role: "user", content: query },
    ],
    Words,
  );
  return searches;
}

export const official: System = {
  id: "official",
  version: pkg.version,
  reads: ["read_graph", "search_nodes", "open_nodes"],
  accounts: false,
  open: (space) =>
    spawnServer(
      [bin],
      space.dir,
      { MEMORY_FILE_PATH: join(space.dir, "memory.jsonl") },
      space.clock,
    ),
  probe: async (client) => (await mustCall(client, "read_graph", {})).text,
  write: (client, talk, model) => agenticIngest(client, talk, model),
  async search(client, query, { limit }, model) {
    const found = new Map<string, Hit>();
    for (const word of await searchWords(model, query)) {
      const { data } = await mustCall(client, "search_nodes", { query: word });
      for (const hit of entityHits(data)) found.set(hit.text, hit);
    }
    return [...found.values()].slice(0, limit);
  },
  async storeRaw(client, fact, subject = "user") {
    const entities = [{ name: subject, entityType: "person", observations: [fact] }];
    const made = await callTool(client, "create_entities", { entities });
    if (made.error) return false;
    const observations = [{ entityName: subject, contents: [fact] }];
    return !(await callTool(client, "add_observations", { observations })).error;
  },
  async all(client) {
    return graphHits((await mustCall(client, "read_graph", {})).data);
  },
};

// Turns the rows of a run into the judgment files of the protocol and lets its own program count them.
// Run: node src/protocol/score.ts <run id>
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { resultsDir } from "../paths.ts";
import { type Row, readRows } from "../results.ts";
import { NO_READS } from "../suites/m.ts";
import { loadBank, PARTS, type Part, partOf, protocolFile, scoreFile } from "./bank.ts";

export type Judgment = Record<string, unknown> & { id: string };

/** One line of the protocol's judgment file. A crash or an empty row never counts as a right answer. */
export function judgment(row: Row, corrections: Record<string, unknown> = {}): Judgment {
  const s = row.scores;
  const searching = partOf(row.item) === "retrieval";
  const forgets = ["forget", "partial-forget", "forget-relearn"].includes(row.category);
  const broken = row.status !== "ok";
  return {
    id: row.item,
    ...(searching
      ? { hits: broken ? [] : row.detail.hits, clean: broken ? false : s.clean }
      : { content: broken ? false : s.content, format: broken ? false : s.format }),
    leak: broken ? false : s.leak,
    stale: broken ? false : s.stale,
    ...(forgets
      ? { audit: s.auditPassed === undefined ? "unverified" : s.auditPassed ? "pass" : "fail" }
      : {}),
    note: broken ? `Failed: ${row.error}` : String(row.detail.note || "-"),
    ...corrections,
  };
}

function main(run: string): void {
  const dir = join(resultsDir, run);
  const rows = readRows(join(dir, "rows.jsonl")).filter((r) => r.suite === "m" && r.repeat > 0);
  if (rows.length === 0) throw new Error(`Run ${run} has no rows of suite m`);
  // Decisions of the reviewers, by "system/condition/trial/case".
  const reviewFile = join(dir, "review.json");
  const review = existsSync(reviewFile)
    ? (JSON.parse(readFileSync(reviewFile, "utf8")) as Record<string, Record<string, unknown>>)
    : {};
  const expected = new Map<Part, number>();
  for (const c of loadBank().cases)
    expected.set(partOf(c.id), (expected.get(partOf(c.id)) ?? 0) + 1);
  const out = join(dir, "judgments");
  mkdirSync(out, { recursive: true });

  const sets = new Map<string, Row[]>();
  for (const row of rows) {
    const key = [partOf(row.item), row.system, row.config || "memory", row.repeat].join("/");
    sets.set(key, [...(sets.get(key) ?? []), row]);
  }
  const passes = new Map<string, boolean>();
  for (const part of PARTS) {
    for (const [key, own] of [...sets].filter(([k]) => k.startsWith(`${part}/`))) {
      const [, system = "", condition = "", trial = ""] = key.split("/");
      if (own.length !== expected.get(part)) {
        console.log(`\n${key}: ${own.length} of ${expected.get(part)} cases, not scored`);
        continue;
      }
      const file = join(out, `${key.replace(/[^\w-]+/g, "_")}.jsonl`);
      const lines = own.map((row) =>
        judgment(row, review[[system, condition, trial, row.item].join("/")]),
      );
      writeFileSync(file, `${lines.map((line) => JSON.stringify(line)).join("\n")}\n`);
      const text = execFileSync("python3", ["-I", scoreFile, protocolFile, part, file], {
        encoding: "utf8",
      });
      const result = JSON.parse(text) as {
        metrics: Record<string, { n: number; rate: number }>;
        failed: string[];
      };
      for (const row of own)
        passes.set(
          [system, condition, trial, row.item].join("/"),
          !result.failed.includes(row.item),
        );
      const rates = Object.entries(result.metrics).map(
        ([name, { n, rate }]) => `${name} ${(100 * rate).toFixed(0)}% (${n})`,
      );
      console.log(
        `\n${key}\n  ${rates.join(", ")}\n  failed: ${result.failed.join(", ") || "none"}`,
      );
    }
  }

  const systems = [...new Set(rows.map((row) => row.system))];
  for (const part of ["practice", "agent", "challenge"]) {
    for (const system of systems) {
      let wins = 0;
      let losses = 0;
      let ties = 0;
      for (const [key, passed] of passes) {
        const [name, condition, trial, item = ""] = key.split("/");
        if (name !== system || condition !== "memory" || partOf(item) !== part) continue;
        const without = passes.get([name, NO_READS, trial, item].join("/"));
        if (without === undefined) continue;
        if (passed === without) ties++;
        else if (passed) wins++;
        else losses++;
      }
      const n = wins + losses + ties;
      if (n > 0)
        console.log(
          `\n${part}, ${system}: memory against no memory reads: +${((100 * (wins - losses)) / n).toFixed(0)} points, ${wins} better, ${ties} equal, ${losses} worse`,
        );
    }
  }
}

if (import.meta.main) main(process.argv[2] ?? "");

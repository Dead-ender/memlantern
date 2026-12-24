import { mkdirSync, rmSync } from "node:fs";
import { join } from "node:path";
import type { Split } from "../../datasets/types.ts";
import type { Model } from "../model.ts";
import type { Row } from "../results.ts";
import type { Space, System } from "../systems/types.ts";

export type Cell = Pick<Row, "system" | "config" | "item" | "category" | "repeat">;
export type Outcome = Pick<Row, "scores" | "detail"> & Partial<Pick<Row, "error" | "ms">>;

/** Work that fills one or more rows. It leaves out rows that an earlier run already has. */
export type Job = {
  cells: Cell[];
  work(wanted: (i: number) => boolean, emit: (i: number, outcome: Outcome) => void): Promise<void>;
};

export type Context = {
  split: Split;
  repeats: number;
  systems: System[];
  model: Model;
  space: (env?: Record<string, string>) => Space;
  /** The LoCoMo file. */
  locomo: string;
};

export type Suite = {
  id: string;
  /** Systems it can measure; the others are left out, which the report says. */
  systems: string[];
  /** What the results depend on, for the hash in meta.json. */
  data(context: Pick<Context, "split" | "locomo">): unknown;
  jobs(context: Context): Job[];
};

/** For suites whose final questions were replaced by those of suite m. */
export function practiceOnly(id: string, split: Split): void {
  if (split === "test")
    throw new Error(`suite ${id} has practice cases only. The final questions are in suite m.`);
}

/** Gives out empty folders inside one work folder. */
export function spaces(work: string, base: Omit<Space, "dir" | "env">): Context["space"] {
  rmSync(work, { recursive: true, force: true });
  let n = 0;
  return (env = {}) => {
    const dir = join(work, String(++n));
    mkdirSync(dir, { recursive: true });
    return { ...base, dir, env };
  };
}

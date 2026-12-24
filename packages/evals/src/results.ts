import {
  appendFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  rmSync,
  truncateSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import type { Usage } from "./model.ts";

export type Row = {
  suite: string;
  system: string;
  /** A variant of the system, such as another retrieval setup. "" for the normal one. */
  config: string;
  item: string;
  category: string;
  repeat: number;
  status: "ok" | "error" | "did_not_run";
  error?: string;
  /** What gets counted. */
  scores: Record<string, number | boolean>;
  /** What a person needs to check the row by hand. */
  detail: Record<string, unknown>;
  usage: Usage;
  ms: number;
  at: string;
};
/** The row that says whether a system could be started. */
export const START_ITEM = "(start)";
export type RowId = Pick<Row, "suite" | "system" | "config" | "item" | "repeat">;
export const rowKey = (r: RowId) => JSON.stringify([r.suite, r.system, r.config, r.item, r.repeat]);

/** What must not change within one run. */
export type Pins = Record<string, unknown>;
export type Meta = { id: string; startedAt: string; pins: Pins; info: Record<string, unknown> };

const alive = (pid: number) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === "EPERM";
  }
};

/** The folder of one run. Every row is on disk before the next item starts. */
export class Results {
  readonly dir: string;
  readonly meta: Meta;
  readonly #rows = new Map<string, Row>();
  readonly #file: string;
  readonly #lock: string;

  /** Starts a run, or continues it if the folder exists and nothing that matters has changed. */
  constructor(
    base: string,
    id: string,
    { pins, info = {}, resume }: { pins: Pins; info?: Record<string, unknown>; resume: boolean },
  ) {
    if (!/^[\w.-]+$/.test(id) || /^\.+$/.test(id)) throw new Error(`Not a usable run id: ${id}`);
    this.dir = join(base, id);
    this.#file = join(this.dir, "rows.jsonl");
    this.#lock = join(this.dir, "lock");
    const metaFile = join(this.dir, "meta.json");
    if (resume !== existsSync(metaFile)) {
      throw new Error(
        resume ? `There is no run "${id}"` : `Run "${id}" exists. Use --resume ${id}`,
      );
    }
    mkdirSync(this.dir, { recursive: true });
    this.#takeLock();
    try {
      if (resume) {
        this.meta = JSON.parse(readFileSync(metaFile, "utf8")) as Meta;
        const changed = [...new Set([...Object.keys(pins), ...Object.keys(this.meta.pins)])].filter(
          (key) => JSON.stringify(pins[key]) !== JSON.stringify(this.meta.pins[key]),
        );
        if (changed.length > 0) {
          throw new Error(
            `This run cannot be continued, because this changed: ${changed.join(", ")}. Start a new run.`,
          );
        }
      } else {
        this.meta = { id, startedAt: new Date().toISOString(), pins, info };
        writeFileSync(metaFile, `${JSON.stringify(this.meta, null, 2)}\n`);
      }
      for (const row of readRows(this.#file, { repair: true })) this.#rows.set(rowKey(row), row);
    } catch (error) {
      this.close();
      throw error;
    }
  }

  #takeLock(): void {
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        writeFileSync(this.#lock, String(process.pid), { flag: "wx" });
        return;
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
        const pid = Number(readFileSync(this.#lock, "utf8"));
        if (pid > 0 && alive(pid)) throw new Error(`This run is in progress (process ${pid})`);
        rmSync(this.#lock, { force: true });
      }
    }
    throw new Error("This run is in progress");
  }

  has(id: RowId): boolean {
    const row = this.#rows.get(rowKey(id));
    return row !== undefined && row.status !== "did_not_run";
  }

  failedToStart(id: RowId): boolean {
    return this.#rows.get(rowKey(id))?.status === "did_not_run";
  }

  add(row: Row): void {
    appendFileSync(this.#file, `${JSON.stringify(row)}\n`);
    this.#rows.set(rowKey(row), row);
  }

  get rows(): Row[] {
    return [...this.#rows.values()];
  }

  close(): void {
    rmSync(this.#lock, { force: true });
  }
}

/** Reads rows; for the same item the last one counts. A half-written last line is dropped. */
export function readRows(file: string, { repair = false } = {}): Row[] {
  if (!existsSync(file)) return [];
  const bytes = readFileSync(file);
  const end = bytes.lastIndexOf(10) + 1;
  if (repair && end < bytes.length) truncateSync(file, end);
  const rows = new Map<string, Row>();
  for (const line of bytes.subarray(0, end).toString("utf8").split("\n")) {
    if (line === "") continue;
    const row = JSON.parse(line) as Row;
    rows.set(rowKey(row), row);
  }
  return [...rows.values()];
}

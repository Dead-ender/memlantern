import { appendFileSync, chmodSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { enableWal } from "../store/sqlite/wal.ts";
import { wipeDeleted } from "../store/sqlite/wipe.ts";

export type UsageRow = {
  at: string;
  requested: string;
  model: string | null;
  ok: boolean;
  status: number | null;
  ms: number;
  promptTokens: number | null;
  completionTokens: number | null;
  usd: number | null;
};

const BUSY_MS = 5000;

/** Cache, daily budget and spending, in one SQLite file so that limits hold across processes. */
export class LlmState {
  readonly #db: DatabaseSync;
  readonly #log: string;

  constructor(dir: string) {
    // Cached answers can contain what the user wrote, so only this user may read them.
    mkdirSync(dir, { recursive: true, mode: 0o700 });
    this.#log = join(dir, "usage.jsonl");
    const file = join(dir, "llm.db");
    this.#db = new DatabaseSync(file, { timeout: BUSY_MS });
    chmodSync(file, 0o600);
    enableWal(this.#db, BUSY_MS);
    this.#db.exec(`create table if not exists cache (key text primary key, answer text not null) strict;
      create table if not exists budget (day text primary key, used integer not null) strict;
      create table if not exists spend (id integer primary key check (id = 1), usd real not null,
        unknown integer not null) strict;
      insert or ignore into spend values (1, 0, 0);`);
  }

  cached(key: string): unknown {
    const row = this.#db.prepare("select answer from cache where key = ?").get(key);
    return row ? JSON.parse(String(row.answer)) : undefined;
  }

  store(key: string, answer: unknown): void {
    this.#db.prepare("insert or replace into cache values (?, ?)").run(key, JSON.stringify(answer));
  }

  clearCache(): void {
    this.#db.exec("pragma secure_delete = on; delete from cache;");
    wipeDeleted(this.#db);
  }

  /** Counts one request against the day. False, and nothing counted, when the limit is reached. */
  spendRequest(now: number, limit: number | null): boolean {
    const day = new Date(now).toISOString().slice(0, 10);
    const { changes } = this.#db
      .prepare(
        `insert into budget values (?1, 1)
         on conflict (day) do update set used = used + 1 where used < ?2`,
      )
      .run(day, limit ?? Number.MAX_SAFE_INTEGER);
    return Number(changes) === 1;
  }

  /** Total charged so far, and whether any paid call did not report its price. */
  spent(): { usd: number; unknown: boolean } {
    const row = this.#db.prepare("select usd, unknown from spend").get();
    return { usd: Number(row?.usd ?? 0), unknown: Number(row?.unknown ?? 0) > 0 };
  }

  addSpend(usd: number | null): void {
    this.#db
      .prepare("update spend set usd = usd + ?, unknown = unknown + ?")
      .run(usd ?? 0, usd === null ? 1 : 0);
  }

  log(row: UsageRow): void {
    appendFileSync(this.#log, `${JSON.stringify(row)}\n`, { mode: 0o600 });
  }

  close(): void {
    this.#db.close();
  }
}

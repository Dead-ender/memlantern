import type { DatabaseSync } from "node:sqlite";
import { StoreError } from "../../errors.ts";

/**
 * Turns on write-ahead logging. SQLite's own waiting does not cover this step, so without a retry it fails
 * at once when several programs create the same file together.
 */
export function enableWal(db: DatabaseSync, waitMs: number): void {
  const deadline = Date.now() + waitMs;
  for (;;) {
    try {
      db.exec("pragma journal_mode = wal");
      return;
    } catch (error) {
      if (!/locked|busy/i.test(String(error))) throw error;
      if (Date.now() >= deadline) {
        throw new StoreError("The database is locked by another program. Try again in a moment.");
      }
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 10 + Math.random() * 20);
    }
  }
}

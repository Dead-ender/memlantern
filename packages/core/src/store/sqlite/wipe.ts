import type { DatabaseSync } from "node:sqlite";
import { StoreError } from "../../errors.ts";

/**
 * Rewrites the file and empties the write-ahead log, so that deleted text is gone from the disk too.
 * SQLite does not raise an error when another reader keeps the log in use; it only reports "busy".
 */
export function wipeDeleted(db: DatabaseSync): void {
  let busy: unknown;
  try {
    db.exec("vacuum");
    busy = db.prepare("pragma wal_checkpoint(truncate)").get()?.busy;
  } catch (error) {
    if (!/locked|busy/i.test(String(error))) throw error;
    busy = 1;
  }
  if (busy) {
    throw new StoreError(
      "Deleted, but another program is using the database, so traces may remain in its files. Close that program and run purge again.",
    );
  }
}

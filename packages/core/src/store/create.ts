import type { Config } from "../config.ts";
import { connectPostgres } from "./postgres/database.ts";
import { PostgresStore } from "./postgres/store.ts";
import { SqliteStore } from "./sqlite/store.ts";
import type { Store } from "./types.ts";

export function createStore({ store, db, pgUrl }: Pick<Config, "store" | "db" | "pgUrl">): Store {
  return store === "postgres"
    ? new PostgresStore(() => connectPostgres(pgUrl ?? ""))
    : new SqliteStore(db);
}

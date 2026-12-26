import { PGlite } from "@electric-sql/pglite";
import { vector } from "@electric-sql/pglite-pgvector";
import type { Database, Sql } from "../../src/store/postgres/database.ts";

/** A real Postgres inside this process. It has one connection, so it says nothing about programs that write together. */
export async function startPglite(): Promise<{ lite: PGlite; connect: () => Promise<Database> }> {
  const lite = await PGlite.create({ extensions: { vector } });
  const on = (target: Pick<PGlite, "query" | "exec">): Sql => ({
    async query(text, values = []) {
      const { rows, affectedRows } = await target.query<Record<string, unknown>>(text, values);
      return { rows, count: affectedRows ?? 0 };
    },
    async exec(text) {
      await target.exec(text);
    },
  });
  const database: Database = {
    ...on(lite),
    transaction: (work) => lite.transaction((tx) => work(on(tx))),
    // Shared by all tests of a file. Closing a store must not stop it.
    close: async () => undefined,
  };
  return { lite, connect: async () => database };
}

/** The same Postgres behind a real network port, to test the driver as well. */
export async function servePglite(lite: PGlite, port = 0) {
  const { PGLiteSocketServer } = await import("@electric-sql/pglite-socket");
  const server = new PGLiteSocketServer({
    db: lite,
    host: "127.0.0.1",
    port,
    maxConnections: 20,
  });
  await server.start();
  return server;
}

/**
 * The server in MEMLANTERN_TEST_PG_URL, if there is one. The tests delete its schema "memlantern", which could be
 * somebody's memory, so the name of the database must contain "test".
 */
export function testServer(url = process.env.MEMLANTERN_TEST_PG_URL): string | undefined {
  if (!url) return undefined;
  if (!/test/i.test(new URL(url).pathname)) {
    throw new Error('The database in MEMLANTERN_TEST_PG_URL must have "test" in its name');
  }
  return url;
}

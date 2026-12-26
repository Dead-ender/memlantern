import { StoreError } from "../../errors.ts";

export type SqlRow = Record<string, unknown>;
export type Sql = {
  /** One statement with its values. */
  query(text: string, values?: unknown[]): Promise<{ rows: SqlRow[]; count: number }>;
  /** Several statements without values. */
  exec(text: string): Promise<void>;
};
/** What the store needs from a Postgres driver. */
export type Database = Sql & {
  /** All or nothing, on one connection. */
  transaction<T>(work: (sql: Sql) => Promise<T>): Promise<T>;
  close(): Promise<void>;
};

const CONNECTIONS = 5;
const CONNECT_MS = 10_000;

const UNREACHABLE = new Set([
  "ECONNREFUSED",
  "ECONNRESET",
  "ENOTFOUND",
  "EHOSTUNREACH",
  "ENETUNREACH",
  "ETIMEDOUT",
  "EPIPE",
  "EAI_AGAIN",
]);
/** Error codes of Postgres that a user can do something about. */
const PROBLEMS: Record<string, string> = {
  "25006": "The Postgres server only allows reading at the moment",
  "42501": "This Postgres user has no right to change the memory",
  "53100": "The disk of the Postgres server is full",
  "53200": "The Postgres server is out of memory",
  "53300": "The Postgres server has too many connections. Try again later",
  "55P03": "The memory in Postgres is locked by another program. Try again later",
  "57014": "The Postgres server stopped the request because it took too long",
};

/** Known problems in words that are safe to show. Other errors stay as they are, and can hold user text. */
function explain(error: unknown): unknown {
  const { code = "", message = "" } = (error ?? {}) as { code?: string; message?: string };
  const known = PROBLEMS[code];
  if (known) return new StoreError(known);
  // Class 08 is about connections, and 57P0x says that the server is stopping or starting.
  const lost =
    UNREACHABLE.has(code) ||
    /^(?:08|57P0)/.test(code) ||
    /^(?:Connection terminated|timeout exceeded when trying to connect|Client has encountered a connection error)/.test(
      message,
    );
  if (!lost) return error;
  const why = code ? ` (${code})` : "";
  return new StoreError(`The Postgres server cannot be reached${why}. Try again later.`);
}
const explained = <T>(work: Promise<T>): Promise<T> =>
  work.catch((error) => {
    throw explain(error);
  });

/** Connects with the `pg` driver, which is loaded only when Postgres is used. */
export async function connectPostgres(url: string): Promise<Database> {
  const { default: pg } = await import("pg");
  let pool: InstanceType<typeof pg.Pool>;
  try {
    pool = new pg.Pool({
      connectionString: url,
      max: CONNECTIONS,
      connectionTimeoutMillis: CONNECT_MS,
      application_name: "memlantern",
      // A waiting connection must not keep a command from ending.
      allowExitOnIdle: true,
    });
  } catch {
    // The driver repeats the address in its message, and the address holds the password.
    throw new StoreError("MEMLANTERN_PG_URL is not a usable Postgres address");
  }
  // The server may close a waiting connection at any time. The next query opens a new one.
  pool.on("error", () => undefined);

  type Queryable = Pick<InstanceType<typeof pg.Pool>, "query">;
  const on = (target: Queryable): Sql => ({
    async query(text, values = []) {
      const { rows, rowCount } = await explained(target.query(text, values));
      return { rows, count: rowCount ?? 0 };
    },
    async exec(text) {
      await explained(target.query(text));
    },
  });
  return {
    ...on(pool),
    async transaction(work) {
      const client = await explained(pool.connect());
      let broken: Error | undefined;
      // Lost between two statements: the next one fails, and that is reported. Unheard, this would end the program.
      const lost = (reason: Error) => {
        broken = reason;
      };
      client.on("error", lost);
      try {
        await explained(client.query("begin"));
        const result = await work(on(client));
        await explained(client.query("commit"));
        return result;
      } catch (error) {
        // If even this fails, the connection is gone, and with it the transaction.
        await client.query("rollback").catch((reason: Error) => {
          broken = reason;
        });
        throw error;
      } finally {
        client.off("error", lost);
        client.release(broken);
      }
    },
    close: () => pool.end(),
  };
}

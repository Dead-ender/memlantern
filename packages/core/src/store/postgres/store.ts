import { readdirSync, readFileSync } from "node:fs";
import {
  EmbedderMismatchError,
  FactNotFoundError,
  FactReplacedError,
  StoreError,
} from "../../errors.ts";
import { uuidv7 } from "../../ids.ts";
import type { Fact, FactState, Message, Scope } from "../../types.ts";
import { cutWords, sameKey, searchTerms } from "../text.ts";
import type {
  ExportOptions,
  ForgetReason,
  NearestOptions,
  NewFact,
  NewLink,
  NewMessage,
  Quote,
  Ranked,
  SavedBatch,
  SearchOptions,
  Store,
} from "../types.ts";
import type { Database, Sql, SqlRow } from "./database.ts";

const FACT = `f.id, f.owner, f.namespace, f.session, f.subject, f.body, f.kind, f.state, f.replaces,
  f.origin, f.created_at, f.forgotten_at, f.forgotten_why`;
/** Uses $1 to $3 for owner, namespace and session. */
const IN_SCOPE = "f.owner = $1 and f.namespace = $2 and (f.session is null or f.session = $3)";
const inScope = (scope: Scope) => [scope.owner, scope.namespace, scope.session ?? null];
const states = (opts?: SearchOptions) =>
  opts?.includeReplaced ? "f.state in ('current', 'replaced')" : "f.state = 'current'";
/** Messages that may be quoted: nothing forgotten, and nothing replaced unless it is asked for. */
const quotable = (opts?: SearchOptions) =>
  `not f.hidden and not f.quiet ${
    opts?.includeReplaced
      ? ""
      : // "array" is calculated once, not again for every message.
        `and f.num <> all(array(
          select src.message_num from memlantern.facts o
          join memlantern.fact_sources src on src.fact_num = o.num
          where o.owner = $1 and o.namespace = $2 and o.state = 'replaced'
        ))`
  }`;
const SAME_KEY = (n: number) => `md5(f.same_key) = md5($${n}) and f.same_key = $${n}`;

/** Any number that no other program is likely to use. Held while the tables are made. */
const SETUP_LOCK = 7_244_103_265;

/** Characters. Postgres refuses words of more than 2,046 bytes, which Chinese text without spaces can have. */
const LONGEST_WORD = 500;
const wordsOf = (text: string) =>
  cutWords(text).map((word) =>
    word.length > LONGEST_WORD ? [...word].slice(0, LONGEST_WORD).join("") : word,
  );

function toFact(row: SqlRow): Fact {
  const text = (key: string) => (row[key] === null ? null : String(row[key]));
  return {
    id: String(row.id),
    owner: String(row.owner),
    namespace: String(row.namespace),
    session: text("session"),
    subject: String(row.subject),
    body: String(row.body),
    kind: row.kind as Fact["kind"],
    state: row.state as FactState,
    replaces: text("replaces"),
    origin: row.origin as Fact["origin"],
    createdAt: String(row.created_at),
    forgottenAt: text("forgotten_at"),
    forgottenWhy: text("forgotten_why"),
  };
}

function toMessage(row: SqlRow): Message {
  return {
    id: String(row.id),
    session: row.session === null ? null : String(row.session),
    role: String(row.role),
    text: String(row.text),
    at: String(row.at),
    ...(row.day === null ? {} : { day: String(row.day) }),
  };
}

/** Facts in a Postgres database with pgvector. Behaves like SqliteStore: both pass the same tests. */
export class PostgresStore implements Store {
  readonly #connect: () => Promise<Database>;
  readonly #now: () => number;
  #open: Database | undefined;
  #dim = 0;

  constructor(connect: () => Promise<Database>, now: () => number = Date.now) {
    this.#connect = connect;
    this.#now = now;
  }

  get #db(): Database {
    if (!this.#open) throw new StoreError("The store is not open");
    return this.#open;
  }

  async open(meta?: { embedModel: string; embedDim: number }): Promise<void> {
    await this.close();
    const db = await this.#connect();
    try {
      this.#dim = await db.transaction(async (sql) => {
        await sql.query("select pg_advisory_xact_lock($1)", [SETUP_LOCK]);
        return prepare(sql, meta);
      });
      this.#open = db;
    } catch (error) {
      await db.close().catch(() => undefined);
      if (error instanceof StoreError) throw error;
      throw new StoreError(`Could not open the memory in Postgres: ${setupProblem(error)}`);
    }
  }

  async close(): Promise<void> {
    const db = this.#open;
    this.#open = undefined;
    await db?.close();
  }

  /** A transaction in which nobody else can change this owner and namespace. */
  #write<T>(scope: Scope, work: (sql: Sql) => Promise<T>): Promise<T> {
    return this.#db.transaction(async (sql) => {
      await sql.query("select pg_advisory_xact_lock(hashtextextended($1, 0))", [
        JSON.stringify(["memlantern", scope.owner, scope.namespace]),
      ]);
      return work(sql);
    });
  }

  #vector(vector: Float32Array): string {
    if (vector.length !== this.#dim) {
      throw new StoreError(`Expected a vector of ${this.#dim} numbers, got ${vector.length}`);
    }
    if (!vector.every(Number.isFinite) || !vector.some((x) => x !== 0)) {
      throw new StoreError("The embedding model returned an unusable vector");
    }
    return `[${vector.join(",")}]`;
  }

  async #insert(
    sql: Sql,
    scope: Scope,
    session: string | null,
    fact: NewFact,
    replaces: string | null,
    vector: string,
  ): Promise<Fact> {
    const now = this.#now();
    const words = wordsOf(`${fact.subject} ${fact.body}`);
    const { rows } = await sql.query(
      `insert into memlantern.facts as f (id, owner, namespace, session, subject, body, same_key, kind, replaces,
         origin, created_at, words, size, embedding)
       values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, memlantern.to_words($12), $13, $14::vector)
       returning f.num, ${FACT}`,
      [
        uuidv7(now),
        scope.owner,
        scope.namespace,
        session,
        fact.subject,
        fact.body,
        sameKey(fact.subject, fact.body),
        fact.kind,
        replaces,
        fact.origin,
        new Date(now).toISOString(),
        words,
        words.length,
        vector,
      ],
    );
    const [row] = rows as [SqlRow];
    await this.#addSources(sql, scope, row.num, fact.sources ?? []);
    return toFact(row);
  }

  async #addSources(sql: Sql, scope: Scope, factNum: unknown, messageIds: string[]) {
    if (messageIds.length === 0) return;
    await sql.query(
      `insert into memlantern.fact_sources (fact_num, message_num)
       select $1, num from memlantern.messages where id = any($2) and owner = $3 and namespace = $4
       on conflict do nothing`,
      [factNum, messageIds, scope.owner, scope.namespace],
    );
  }

  async #hideSources(sql: Sql, scope: Scope, factNums: unknown[]): Promise<void> {
    await sql.query(
      `update memlantern.messages set hidden = true where owner = $1 and namespace = $2
       and num in (select message_num from memlantern.fact_sources where fact_num = any($3))`,
      [scope.owner, scope.namespace, factNums],
    );
  }

  async #same(sql: Sql, scope: Scope, subject: string, body: string): Promise<Fact | null> {
    const { rows } = await sql.query(
      `select ${FACT} from memlantern.facts f where ${IN_SCOPE} and ${SAME_KEY(4)} and f.state = 'current'
       order by f.num limit 1`,
      [...inScope(scope), sameKey(subject, body)],
    );
    return rows[0] ? toFact(rows[0]) : null;
  }

  async addFact(scope: Scope, fact: NewFact, vector: Float32Array): Promise<Fact> {
    const text = this.#vector(vector);
    return this.#write(scope, (sql) =>
      this.#insert(sql, scope, scope.session ?? null, fact, null, text),
    );
  }

  async addFactOnce(
    scope: Scope,
    fact: NewFact,
    vector: Float32Array,
  ): Promise<{ fact: Fact; duplicate: boolean }> {
    const text = this.#vector(vector);
    return this.#write(scope, async (sql) => {
      const same = await this.#same(sql, scope, fact.subject, fact.body);
      if (same) return { fact: same, duplicate: true };
      return {
        fact: await this.#insert(sql, scope, scope.session ?? null, fact, null, text),
        duplicate: false,
      };
    });
  }

  async replaceFact(
    scope: Scope,
    oldId: string,
    fact: NewFact,
    vector: Float32Array,
  ): Promise<Fact> {
    const text = this.#vector(vector);
    return this.#write(scope, async (sql) => {
      const { rows } = await sql.query(
        `select f.num, f.state, f.session from memlantern.facts f where ${IN_SCOPE} and f.id = $4`,
        [...inScope(scope), oldId],
      );
      const [old] = rows;
      if (old?.state === "replaced") {
        const latest = await this.#latest(sql, scope, oldId);
        if (latest) {
          throw new FactReplacedError(
            `That fact was already corrected. Correct the current one instead: ${latest}`,
          );
        }
      }
      if (old?.state !== "current") {
        throw new FactNotFoundError(
          "There is no current fact with that id. Use recall to find it.",
        );
      }
      await sql.query(
        "update memlantern.facts set state = 'replaced' where num = $1 and owner = $2 and namespace = $3",
        [old.num, scope.owner, scope.namespace],
      );
      const session = old.session === null ? null : String(old.session);
      const joined = await this.#join(sql, scope, session, fact, oldId);
      return joined ?? this.#insert(sql, scope, session, fact, oldId, text);
    });
  }

  /** Follows corrections forward to the current fact, if there still is one. */
  async #latest(sql: Sql, scope: Scope, id: string): Promise<string | undefined> {
    const { rows } = await sql.query(
      `with recursive newer (id, state) as (
         select id, state from memlantern.facts where replaces = $1 and owner = $2 and namespace = $3
         union
         select f.id, f.state from memlantern.facts f join newer n on f.replaces = n.id
         where f.owner = $2 and f.namespace = $3
       ) select id from newer where state = 'current'`,
      [id, scope.owner, scope.namespace],
    );
    return rows[0] ? String(rows[0].id) : undefined;
  }

  /** If the corrected words are already stored, that fact takes over the history instead of a double. */
  async #join(
    sql: Sql,
    scope: Scope,
    session: string | null,
    fact: NewFact,
    oldId: string,
  ): Promise<Fact | undefined> {
    const { owner, namespace } = scope;
    const { rows } = await sql.query(
      `select f.num, f.id from memlantern.facts f where f.owner = $1 and f.namespace = $2
       and f.session is not distinct from $3 and ${SAME_KEY(4)} and f.state = 'current' order by f.num limit 1`,
      [owner, namespace, session, sameKey(fact.subject, fact.body)],
    );
    const [row] = rows;
    if (!row) return undefined;
    // Both histories end here, so the one being corrected goes behind the oldest entry of the other.
    // They cannot overlap: a fact is replaced only once.
    await sql.query(
      `with recursive older (id, replaces) as (
         select id, replaces from memlantern.facts where id = $1 and owner = $2 and namespace = $3
         union
         select f.id, f.replaces from memlantern.facts f join older o on f.id = o.replaces
         where f.owner = $2 and f.namespace = $3
       ) update memlantern.facts set replaces = $4
         where owner = $2 and namespace = $3 and id = (select id from older where replaces is null)`,
      [row.id, owner, namespace, oldId],
    );
    await this.#addSources(sql, scope, row.num, fact.sources ?? []);
    const saved = await sql.query(
      `select ${FACT} from memlantern.facts f where f.num = $1 and f.owner = $2 and f.namespace = $3`,
      [row.num, owner, namespace],
    );
    return toFact(saved.rows[0] as SqlRow);
  }

  async findSame(scope: Scope, subject: string, body: string): Promise<Fact | null> {
    return this.#same(this.#db, scope, subject, body);
  }

  async findForgotten(scope: Scope, subject: string, body: string): Promise<Fact | null> {
    if (await this.#same(this.#db, scope, subject, body)) return null;
    const { rows } = await this.#db.query(
      `select ${FACT} from memlantern.facts f where f.owner = $1 and f.namespace = $2 and ${SAME_KEY(3)}
       and f.state = 'forgotten' order by f.forgotten_at desc, f.num desc limit 1`,
      [scope.owner, scope.namespace, sameKey(subject, body)],
    );
    return rows[0] ? toFact(rows[0]) : null;
  }

  async findFact(scope: Scope, id: string): Promise<Fact | null> {
    return this.#find(this.#db, scope, id);
  }

  async #find(sql: Sql, scope: Scope, id: string): Promise<Fact | null> {
    const { rows } = await sql.query(
      `select ${FACT} from memlantern.facts f where f.id = $1 and f.owner = $2 and f.namespace = $3`,
      [id, scope.owner, scope.namespace],
    );
    return rows[0] ? toFact(rows[0]) : null;
  }

  async addSources(scope: Scope, factId: string, messageIds: string[]): Promise<void> {
    await this.#write(scope, async (sql) => {
      const { rows } = await sql.query(
        "select num, state from memlantern.facts where id = $1 and owner = $2 and namespace = $3",
        [factId, scope.owner, scope.namespace],
      );
      const [fact] = rows;
      if (!fact) return;
      await this.#addSources(sql, scope, fact.num, messageIds);
      if (fact.state === "forgotten") await this.#hideSources(sql, scope, [fact.num]);
    });
  }

  async saidAt(scope: Scope, ids: string[]): Promise<Record<string, string>> {
    const { rows } = await this.#db.query(
      `select f.id, coalesce(max(m.at), f.created_at) as said from memlantern.facts f
       left join memlantern.fact_sources fs on fs.fact_num = f.num
       left join memlantern.messages m on m.num = fs.message_num
       where ${IN_SCOPE} and f.id = any($4) group by f.id, f.created_at`,
      [...inScope(scope), ids],
    );
    return Object.fromEntries(rows.map((row) => [String(row.id), String(row.said)]));
  }

  async forgetFact(scope: Scope, id: string, why: ForgetReason): Promise<boolean> {
    return this.#write(scope, async (sql) => {
      const gone = await this.#forget(sql, scope, id, why);
      await this.#quiet(sql, scope, gone);
      return gone.length > 0;
    });
  }

  /** Marks messages with a word that only these forgotten facts use, or with all that one of them says. */
  async #quiet(sql: Sql, scope: Scope, nums: unknown[]): Promise<void> {
    const { owner, namespace } = scope;
    const { rows } = await sql.query(
      `select subject, body from memlantern.facts where owner = $1 and namespace = $2 and num = any($3)`,
      [owner, namespace, nums],
    );
    for (const { body } of rows) {
      const all = searchTerms(String(body))
        .map(wordsOf)
        .filter((words) => words.length > 0);
      if (all.length === 0) continue;
      await sql.query(
        `update memlantern.messages m set quiet = true where m.owner = $1 and m.namespace = $2 and not m.quiet
           and not exists (
             select 1 from jsonb_array_elements($3::jsonb) as term
             where not m.words @@ memlantern.to_term(array(select jsonb_array_elements_text(term)))
           )`,
        [owner, namespace, JSON.stringify(all)],
      );
    }
    const terms = [...new Set(rows.flatMap((f) => searchTerms(`${f.subject} ${f.body}`)))]
      .map(wordsOf)
      .filter((words) => words.length > 0);
    for (const words of terms)
      await sql.query(
        `update memlantern.messages m set quiet = true where m.owner = $1 and m.namespace = $2 and not m.quiet
           and m.words @@ memlantern.to_term($3::text[])
           and not exists (
             select 1 from memlantern.facts f where f.owner = $1 and f.namespace = $2
               and f.state = 'current' and f.words @@ memlantern.to_term($3::text[])
           )`,
        [owner, namespace, words],
      );
  }

  async forgetPart(
    scope: Scope,
    id: string,
    why: ForgetReason,
    keep: string,
    vector: Float32Array,
  ): Promise<Fact | null> {
    const text = this.#vector(vector);
    return this.#write(scope, async (sql) => {
      const old = await this.#find(sql, scope, id);
      const gone = old ? await this.#forget(sql, scope, id, why, "current") : [];
      if (!old || gone.length === 0) return null;
      const { subject, kind, session } = old;
      const { owner, namespace } = scope;
      const home = session === null ? { owner, namespace } : { owner, namespace, session };
      const part: NewFact = { subject, body: keep, kind, origin: "stated" };
      const kept =
        (await this.#same(sql, home, subject, keep)) ??
        (await this.#insert(sql, home, session, part, null, text));
      await this.#quiet(sql, scope, gone);
      return kept;
    });
  }

  /** Returns the facts that are forgotten now. With `only`, facts in another state are left alone. */
  async #forget(
    sql: Sql,
    scope: Scope,
    id: string,
    why: ForgetReason,
    only?: FactState,
  ): Promise<unknown[]> {
    const { owner, namespace } = scope;
    const target = await this.#find(sql, scope, id);
    if (!target || target.state === "forgotten") return [];
    if (only !== undefined && target.state !== only) return [];
    // "asked": earlier versions go too. The same words can also be stored a second time as something outdated.
    const { rows } = await sql.query(
      `with recursive older (num, replaces, same_key) as (
         select num, replaces, same_key from memlantern.facts where id = $1 and owner = $2 and namespace = $3
         union
         select f.num, f.replaces, f.same_key from memlantern.facts f join older o on f.id = o.replaces
         where f.owner = $2 and f.namespace = $3 and $4
       )
       select num from older
       union
       select num from memlantern.facts where owner = $2 and namespace = $3 and state = 'replaced'
         and md5(same_key) in (select md5(same_key) from older) and same_key in (select same_key from older)`,
      [id, owner, namespace, why === "asked"],
    );
    const nums = rows.map((row) => row.num);
    await sql.query(
      `update memlantern.facts set state = 'forgotten', forgotten_at = coalesce(forgotten_at, $4),
         forgotten_why = coalesce(forgotten_why, $5)
       where owner = $1 and namespace = $2 and num = any($3)`,
      [owner, namespace, nums, new Date(this.#now()).toISOString(), why],
    );
    await this.#hideSources(sql, scope, nums);
    return nums;
  }

  async purge(scope: Scope): Promise<number> {
    const { owner, namespace } = scope;
    const purged = await this.#write(scope, async (sql) => {
      await sql.query(
        "delete from memlantern.messages where owner = $1 and namespace = $2 and hidden",
        [owner, namespace],
      );
      const { count } = await sql.query(
        "delete from memlantern.facts where owner = $1 and namespace = $2 and state = 'forgotten'",
        [owner, namespace],
      );
      return count;
    });
    // Deleted rows stay in the files of the tables until those are written anew.
    // Even with nothing to delete: an earlier purge may have been interrupted before this step.
    try {
      for (const table of ["facts", "messages", "links", "fact_sources"])
        await this.#db.exec(`vacuum full memlantern.${table}`);
    } catch {
      throw new StoreError(
        "The forgotten facts are deleted, but Postgres could not clean its files. Run purge again as the owner of the tables, while no other program uses them.",
      );
    }
    return purged;
  }

  async nearest(
    scope: Scope,
    vector: Float32Array,
    n: number,
    opts?: NearestOptions,
  ): Promise<Ranked[]> {
    // Exact, within the scope. An index would search first and filter later, and could miss facts.
    const { rows } = await this.#db.query(
      `select f.id, f.embedding <=> $4::vector as distance from memlantern.facts f
       where ${IN_SCOPE} and ${opts?.onlyForgotten ? "f.state = 'forgotten'" : states(opts)}
       order by distance, f.num limit $5`,
      [...inScope(scope), this.#vector(vector), n],
    );
    return rows.map((row) => ({ id: String(row.id), score: 1 - Number(row.distance) }));
  }

  async keyword(scope: Scope, query: string, n: number, opts?: SearchOptions): Promise<Ranked[]> {
    const rows = await this.#search("facts", scope, query, n, states(opts), "f.id");
    return rows.map((row) => ({ id: String(row.id), score: Number(row.score) }));
  }

  async searchMessages(scope: Scope, query: string, n: number): Promise<Message[]> {
    const columns = "f.id, f.session, f.role, f.text, f.at, f.day";
    return (await this.#search("messages", scope, query, n, "not f.hidden", columns)).map(
      toMessage,
    );
  }

  async indexMessages(scope: Scope, ids: string[], vectors: Float32Array[]): Promise<void> {
    const texts = vectors.map((vector) => this.#vector(vector));
    if (ids.length === 0) return;
    await this.#db.query(
      `update memlantern.messages m set embedding = v.vector::vector
       from unnest($3::text[], $4::text[]) as v (id, vector)
       where m.owner = $1 and m.namespace = $2 and m.id = v.id and m.embedding is null`,
      [scope.owner, scope.namespace, ids, texts],
    );
  }

  async messagesByWords(
    scope: Scope,
    query: string,
    n: number,
    opts?: SearchOptions,
  ): Promise<Ranked[]> {
    const rows = await this.#search("messages", scope, query, n, quotable(opts), "f.id");
    return rows.map((row) => ({ id: String(row.id), score: Number(row.score) }));
  }

  async messagesByMeaning(
    scope: Scope,
    vector: Float32Array,
    n: number,
    opts?: SearchOptions,
  ): Promise<Ranked[]> {
    const { rows } = await this.#db.query(
      `select f.id, f.embedding <=> $4::vector as distance from memlantern.messages f
       where ${IN_SCOPE} and f.embedding is not null and ${quotable(opts)}
       order by distance, f.num limit $5`,
      [...inScope(scope), this.#vector(vector), n],
    );
    return rows.map((row) => ({ id: String(row.id), score: 1 - Number(row.distance) }));
  }

  async quotes(scope: Scope, ids: string[], opts?: SearchOptions): Promise<Quote[]> {
    const { rows } = await this.#db.query(
      `select f.id, f.session, f.role, f.text, f.at, f.day, f.batch_key, f.position
       from unnest($4::text[]) with ordinality as s (id, place)
       join memlantern.messages f on f.id = s.id
       where ${IN_SCOPE} and ${quotable(opts)} order by s.place`,
      [...inScope(scope), [...new Set(ids)]],
    );
    const next = await this.#db.query(
      `select f.id, f.session, f.role, f.text, f.at, f.day, s.place
       from unnest($4::text[], $5::int[]) with ordinality as s (batch_key, position, place)
       join memlantern.messages f on f.batch_key = s.batch_key and f.position = s.position
       where ${IN_SCOPE} and ${quotable(opts)}`,
      [
        ...inScope(scope),
        rows.map((row) => row.batch_key),
        rows.map((row) => Number(row.position) + 1),
      ],
    );
    const replies = new Map(next.rows.map((row) => [Number(row.place), toMessage(row)]));
    return rows.map((row, i) => {
      const reply = replies.get(i + 1);
      return { message: toMessage(row), ...(reply ? { reply } : {}) };
    });
  }

  /** Any of the words, best first by BM25: rare words count more, and long texts less. */
  async #search(
    table: "facts" | "messages",
    scope: Scope,
    query: string,
    n: number,
    where: string,
    columns: string,
  ): Promise<SqlRow[]> {
    const terms = searchTerms(query)
      .map(wordsOf)
      .filter((words) => words.length > 0);
    if (terms.length === 0) return [];
    const { rows } = await this.#db.query(
      // "materialized": calculated once. Otherwise Postgres may do it again for every row.
      `with terms as materialized (
         -- \`word\` only for terms of a single word.
         select distinct memlantern.to_term(list) as term,
           case when cardinality(list) = 1 then memlantern.stem(list[1]) end as word
         from jsonb_array_elements($4::jsonb), lateral (
           select array(select jsonb_array_elements_text(value)) as list
         ) as cut
       ), scoped as materialized (
         select f.num, f.words, f.size from memlantern.${table} f where ${IN_SCOPE} and ${where}
       ), totals as materialized (
         select count(*)::float8 as n, greatest(avg(size), 1)::float8 as size from scoped
       ), hits as materialized (
         select t.term, s.num, s.size::float8 as size,
           -- How often a word occurs. A phrase counts once.
           coalesce((
             select cardinality(u.positions) from unnest(s.words) u where u.lexeme = t.word
           ), 1)::float8 as times
         from terms t join scoped s on s.words @@ t.term
       ), found as materialized (
         select term, count(*)::float8 as n from hits group by term
       ), best as materialized (
         select h.num, sum(ln(1 + (t.n - f.n + 0.5) / (f.n + 0.5))
           * h.times * 2.2 / (h.times + 1.2 * (0.25 + 0.75 * h.size / t.size))) as score
         from hits h join found f on f.term = h.term cross join totals t
         group by h.num order by score desc, h.num limit $5
       )
       select ${columns}, b.score from best b join memlantern.${table} f on f.num = b.num
       where ${IN_SCOPE} order by b.score desc, f.num`,
      [...inScope(scope), JSON.stringify(terms), n],
    );
    return rows;
  }

  async linked(scope: Scope, ids: string[], n: number, opts?: SearchOptions): Promise<Ranked[]> {
    const { rows } = await this.#db.query(
      // Two searches instead of an "or", which no index can answer.
      `with seeds as materialized (
         select id, place from unnest($4::text[]) with ordinality as s (id, place)
       ), near as materialized (
         select l.to_fact as id, s.place from seeds s join memlantern.links l on l.from_fact = s.id
         union all
         select l.from_fact, s.place from seeds s join memlantern.links l on l.to_fact = s.id
       )
       select f.id, min(near.place) - 1 as seed from near join memlantern.facts f on f.id = near.id
       where ${IN_SCOPE} and ${states(opts)} group by f.id, f.num order by seed, f.num limit $5`,
      [...inScope(scope), ids, n],
    );
    return rows.map((row) => ({ id: String(row.id), score: 1 / (1 + Number(row.seed)) }));
  }

  async facts(scope: Scope, ids: string[], opts?: { includeAll?: boolean }): Promise<Fact[]> {
    const { rows } = await this.#db.query(
      `select ${FACT} from unnest($4::text[]) with ordinality as s (id, place)
       join memlantern.facts f on f.id = s.id
       where ${IN_SCOPE} ${opts?.includeAll ? "" : "and f.state = 'current'"} order by s.place`,
      [...inScope(scope), [...new Set(ids)]],
    );
    return rows.map(toFact);
  }

  async addLinks(scope: Scope, links: NewLink[]): Promise<number> {
    return this.#write(scope, async (sql) => {
      let added = 0;
      for (const { from, to, label } of links) {
        const now = this.#now();
        const visible = await sql.query(
          `select f.id from memlantern.facts f where ${IN_SCOPE} and f.id = any($4) and f.state = 'current'`,
          [...inScope(scope), [from, to]],
        );
        if (visible.rows.length !== 2) continue;
        const { count } = await sql.query(
          `insert into memlantern.links (id, owner, namespace, from_fact, to_fact, label, created_at)
           values ($1, $2, $3, $4, $5, $6, $7) on conflict do nothing`,
          [uuidv7(now), scope.owner, scope.namespace, from, to, label, new Date(now).toISOString()],
        );
        added += count;
      }
      return added;
    });
  }

  async links(scope: Scope, opts?: ExportOptions): Promise<NewLink[]> {
    const shown = (f: string) =>
      opts?.audit
        ? ""
        : `and ${f}.state <> 'forgotten' and (${f}.session is null or ${f}.session = $3)`;
    const { rows } = await this.#db.query(
      `select l.from_fact, l.to_fact, l.label from memlantern.links l
       join memlantern.facts a on a.id = l.from_fact join memlantern.facts b on b.id = l.to_fact
       where l.owner = $1 and l.namespace = $2 ${shown("a")} ${shown("b")} order by l.id collate "C"`,
      opts?.audit ? [scope.owner, scope.namespace] : inScope(scope),
    );
    return rows.map((row) => ({
      from: String(row.from_fact),
      to: String(row.to_fact),
      label: String(row.label),
    }));
  }

  async addMessages(
    scope: Scope,
    messages: NewMessage[],
    batchKey: string,
    hide: boolean[] = [],
  ): Promise<Message[]> {
    const { owner, namespace } = scope;
    return this.#write(scope, async (sql) => {
      const now = this.#now();
      for (const [position, message] of messages.entries()) {
        const words = wordsOf(message.text);
        await sql.query(
          `insert into memlantern.messages (id, owner, namespace, session, role, text, at, day, batch_key, position,
             hidden, words, size)
           values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, memlantern.to_words($12), $13) on conflict do nothing`,
          [
            uuidv7(now),
            owner,
            namespace,
            scope.session ?? null,
            message.role,
            message.text,
            message.at ?? new Date(now).toISOString(),
            message.day ?? null,
            batchKey,
            position,
            hide[position] ?? false,
            words,
            words.length,
          ],
        );
      }
      const { rows } = await sql.query(
        `select id, session, role, text, at, day from memlantern.messages
         where owner = $1 and namespace = $2 and batch_key = $3 order by position`,
        [owner, namespace, batchKey],
      );
      return rows.map(toMessage);
    });
  }

  async hidden(scope: Scope, messages: NewMessage[]): Promise<boolean[]> {
    const { rows } = await this.#db.query(
      `select exists (
         select 1 from memlantern.messages m where m.owner = $1 and m.namespace = $2 and m.hidden
         and md5(m.text) = md5(said.text) and m.text = said.text and m.role = said.role
         and (said.at is null or m.at = said.at)
       ) as found
       from jsonb_to_recordset($3::jsonb) as said (place int, role text, text text, at text) order by said.place`,
      [
        scope.owner,
        scope.namespace,
        JSON.stringify(messages.map(({ role, text, at }, place) => ({ place, role, text, at }))),
      ],
    );
    return rows.map((row) => row.found === true);
  }

  async heard(scope: Scope, ids: string[], opts?: SearchOptions): Promise<Record<string, Message>> {
    const { rows } = await this.#db.query(
      // Only the newest message counts, even if its words cannot be shown. An older one may say what was true
      // before: a conversation that is added late is linked to the fact that is true now.
      `with picked as materialized (
         select f.num, f.id from memlantern.facts f where ${IN_SCOPE} and f.id = any($4)
       ), newest as materialized (
         select p.id as fact, m.* from picked p cross join lateral (
           select m.* from memlantern.fact_sources fs join memlantern.messages m on m.num = fs.message_num
           where fs.fact_num = p.num order by m.at desc, m.num desc limit 1
         ) as m
       )
       select m.fact, m.id, m.session, m.role, m.text, m.at, m.day from newest m
       where m.owner = $1 and m.namespace = $2 and (m.session is null or m.session = $3) and not m.hidden
         and not exists (
           select 1 from memlantern.fact_sources other join memlantern.facts o on o.num = other.fact_num
           where other.message_num = m.num
             and (o.state = 'forgotten' or (o.state = 'replaced' and not $5))
         )`,
      [...inScope(scope), ids, opts?.includeReplaced ?? false],
    );
    return Object.fromEntries(rows.map((row) => [String(row.fact), toMessage(row)]));
  }

  async batch(scope: Scope, key: string): Promise<SavedBatch | null> {
    const { rows } = await this.#db.query(
      `select added, replaced, links, digest, prompts from memlantern.batches
       where owner = $1 and namespace = $2 and batch_key = $3`,
      [scope.owner, scope.namespace, key],
    );
    const [row] = rows;
    return row
      ? {
          added: Number(row.added),
          replaced: Number(row.replaced),
          links: Number(row.links),
          digest: String(row.digest),
          prompts: String(row.prompts),
        }
      : null;
  }

  async saveBatch(scope: Scope, key: string, result: SavedBatch): Promise<void> {
    await this.#db.query(
      `insert into memlantern.batches (owner, namespace, batch_key, added, replaced, links, digest, prompts, created_at)
       values ($1, $2, $3, $4, $5, $6, $7, $8, $9)
       on conflict (owner, namespace, batch_key) do update set added = excluded.added,
         replaced = excluded.replaced, links = excluded.links, digest = excluded.digest,
         prompts = excluded.prompts, created_at = excluded.created_at`,
      [
        scope.owner,
        scope.namespace,
        key,
        result.added,
        result.replaced,
        result.links,
        result.digest,
        result.prompts,
        new Date(this.#now()).toISOString(),
      ],
    );
  }

  async exportAll(scope: Scope, opts?: ExportOptions): Promise<Fact[]> {
    const { rows } = opts?.audit
      ? await this.#db.query(
          `select ${FACT} from memlantern.facts f where f.owner = $1 and f.namespace = $2 order by f.num`,
          [scope.owner, scope.namespace],
        )
      : await this.#db.query(
          `select ${FACT} from memlantern.facts f where ${IN_SCOPE} and f.state <> 'forgotten' order by f.num`,
          inScope(scope),
        );
    return rows.map(toFact);
  }
}

/** Makes or updates the tables, and checks that the vectors fit. Returns the length of the vectors. */
async function prepare(sql: Sql, meta?: { embedModel: string; embedDim: number }): Promise<number> {
  const { rows } = await sql.query("select to_regclass('memlantern.meta') is not null as found");
  if (rows[0]?.found !== true) {
    if (!meta) throw new StoreError("There is no memory yet in this Postgres database");
    await makeVectors(sql);
    await sql.exec(`create schema if not exists memlantern;
      create table memlantern.meta (key text primary key, value text not null)`);
    await sql.query("insert into memlantern.meta values ('version', '0')");
  }
  const saved = new Map(
    (await sql.query("select key, value from memlantern.meta")).rows.map((row) => [
      String(row.key),
      String(row.value),
    ]),
  );
  await migrate(sql, Number(saved.get("version")));
  // Not in the numbered files, because only here the length of the vectors is known.
  const addMessageVectors = async (dim: number) => {
    const { rows } = await sql.query(
      `select 1 from information_schema.columns
       where table_schema = 'memlantern' and table_name = 'messages' and column_name = 'embedding'`,
    );
    if (rows.length === 0)
      await sql.exec(
        `alter table memlantern.messages add column embedding vector(${Math.trunc(dim)})`,
      );
  };

  const embedder = saved.get("embedder");
  if (!meta) {
    if (!embedder) throw new StoreError("There is no memory yet in this Postgres database");
    const dim = Number(JSON.parse(embedder)[1]);
    await addMessageVectors(dim);
    return dim;
  }
  const { embedModel, embedDim } = meta;
  const wanted = JSON.stringify([embedModel, embedDim]);
  if (embedder === undefined) {
    await sql.query("insert into memlantern.meta values ('embedder', $1)", [wanted]);
    await sql.exec(
      `alter table memlantern.facts add column embedding vector(${Math.trunc(embedDim)}) not null`,
    );
  } else if (embedder !== wanted) {
    const [model, dim] = JSON.parse(embedder);
    throw new EmbedderMismatchError(
      `This database was made with the embedding model "${model}" (${dim} numbers per fact), but the current one is "${embedModel}" (${embedDim}). Switch back to the first model, or export the facts and re-embed them into a new database.`,
    );
  }
  await addMessageVectors(embedDim);
  return embedDim;
}

/** Needs a special right on many servers, so it is only asked for if it is missing. */
async function makeVectors(sql: Sql): Promise<void> {
  const { rows } = await sql.query("select 1 from pg_extension where extname = 'vector'");
  if (rows.length > 0) return;
  try {
    await sql.exec("create extension vector");
  } catch {
    throw new StoreError(
      'This Postgres database needs the pgvector extension. Install pgvector on the server, then run "create extension vector" as an administrator.',
    );
  }
}

/**
 * Runs the numbered .sql files that this database has not had yet. In the built package they lie next to those
 * of SQLite, so their folder has another name.
 */
async function migrate(sql: Sql, version: number): Promise<void> {
  const folder = new URL("./migrations-postgres/", import.meta.url);
  const files = readdirSync(folder)
    .filter((name) => name.endsWith(".sql"))
    .sort();
  if (version > files.length) {
    throw new StoreError(
      "This database was made by a newer version of memlantern. Update memlantern to open it.",
    );
  }
  for (const name of files.slice(version))
    await sql.exec(readFileSync(new URL(name, folder), "utf8"));
  await sql.query("update memlantern.meta set value = $1 where key = 'version'", [
    String(files.length),
  ]);
}

/** Why the memory could not be opened. Nothing is stored yet, so the message cannot hold user text. */
function setupProblem(error: unknown): string {
  const { code, message } = error as { code?: string; message?: string };
  if (code === "28P01" || code === "28000") return "the user name or password is not accepted";
  if (code === "3D000") return "there is no database with this name";
  if (code === "42501") return "this user may not create the tables";
  return message || code || "unknown problem";
}

import { chmodSync, mkdirSync, readdirSync, readFileSync } from "node:fs";
import { dirname } from "node:path";
import { DatabaseSync, type SQLInputValue } from "node:sqlite";
import * as sqliteVec from "sqlite-vec";
import {
  EmbedderMismatchError,
  FactNotFoundError,
  FactReplacedError,
  StoreError,
} from "../../errors.ts";
import { uuidv7 } from "../../ids.ts";
import type { Fact, FactState, Message, Scope } from "../../types.ts";
import { sameKey, searchTerms } from "../text.ts";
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
import { enableWal } from "./wal.ts";
import { wipeDeleted } from "./wipe.ts";

type Row = Record<string, SQLInputValue>;

/** States as stored next to the vectors, where only simple comparisons are possible. */
const STATE = { current: 0n, replaced: 1n, forgotten: 2n } as const;

const FACT = `f.id, f.owner, f.namespace, f.session, f.subject, f.body, f.kind, f.state, f.replaces,
  f.origin, f.created_at, f.forgotten_at, f.forgotten_why`;
/** Takes owner, namespace and session, in that order. */
const IN_SCOPE = "f.owner = ? and f.namespace = ? and (f.session is null or f.session = ?)";

const inScope = (scope: Scope): SQLInputValue[] => [
  scope.owner,
  scope.namespace,
  scope.session ?? null,
];
const states = (opts?: SearchOptions) =>
  opts?.includeReplaced ? "f.state in ('current', 'replaced')" : "f.state = 'current'";
/** One vector partition per owner and namespace. JSON keeps ("a","b c") and ("a b","c") apart. */
const partition = (scope: Scope) => JSON.stringify([scope.owner, scope.namespace]);

function toFact(row: Row): Fact {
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

/** Messages that may be quoted: nothing forgotten, and nothing replaced unless it is asked for. */
const QUOTABLE = `f.hidden = 0 and f.quiet = 0 and (? or not exists (
  select 1 from fact_sources src join facts o on o.num = src.fact_num
  where src.message_num = f.num and o.state = 'replaced'
))`;

function toMessage(row: Row): Message {
  return {
    id: String(row.id),
    session: row.session === null ? null : String(row.session),
    role: String(row.role),
    text: String(row.text),
    at: String(row.at),
    ...(row.day === null ? {} : { day: String(row.day) }),
  };
}

/** Facts in one local SQLite file, with sqlite-vec for vectors and FTS5 for words. */
export class SqliteStore implements Store {
  readonly #path: string;
  readonly #now: () => number;
  readonly #busyMs: number;
  #open: DatabaseSync | undefined;
  #dim = 0;

  /** `busyMs`: how long to wait for another program that is writing. */
  constructor(path: string, now: () => number = Date.now, busyMs = 5000) {
    this.#path = path;
    this.#now = now;
    this.#busyMs = busyMs;
  }

  get #db(): DatabaseSync {
    if (!this.#open) throw new StoreError("The store is not open");
    return this.#open;
  }

  async open(meta?: { embedModel: string; embedDim: number }): Promise<void> {
    await this.close();
    try {
      this.#openFile(meta);
    } catch (error) {
      if (error instanceof StoreError) throw error;
      const reason = error instanceof Error ? error.message : "unknown problem";
      throw new StoreError(`Could not open the memory database at ${this.#path}: ${reason}`);
    }
  }

  #openFile(meta?: { embedModel: string; embedDim: number }): void {
    const inMemory = this.#path === ":memory:";
    if (!inMemory) mkdirSync(dirname(this.#path), { recursive: true, mode: 0o700 });
    const db = new DatabaseSync(this.#path, { allowExtension: true, timeout: this.#busyMs });
    try {
      if (!inMemory) chmodSync(this.#path, 0o600);
      sqliteVec.load(db);
      db.enableLoadExtension(false);
      // secure_delete overwrites deleted rows, which purge relies on.
      enableWal(db, this.#busyMs);
      db.exec("pragma foreign_keys = on; pragma secure_delete = on;");
      this.#open = db;
      this.#transaction(() => {
        migrate(db);
        this.#checkEmbedder(meta);
      });
    } catch (error) {
      this.#open = undefined;
      db.close();
      throw error;
    }
  }

  async close(): Promise<void> {
    this.#open?.close();
    this.#open = undefined;
  }

  #checkEmbedder(meta?: { embedModel: string; embedDim: number }): void {
    const saved = this.#db.prepare("select value from meta where key = 'embedder'").get();
    if (!meta) {
      if (!saved) throw new StoreError("This is not a memlantern database");
      this.#dim = Number(JSON.parse(String(saved.value))[1]);
      this.#makeMessageVectors();
      return;
    }
    const { embedModel, embedDim } = meta;
    this.#dim = embedDim;
    const wanted = JSON.stringify([embedModel, embedDim]);
    if (!saved) {
      this.#db.prepare("insert into meta values ('embedder', ?)").run(wanted);
      this.#db.exec(`create virtual table vectors using vec0(
        num integer primary key, scope text partition key, session text, state integer,
        embedding float[${Math.trunc(embedDim)}] distance_metric=cosine)`);
    } else if (saved.value !== wanted) {
      const [model, dim] = JSON.parse(String(saved.value));
      throw new EmbedderMismatchError(
        `This database was made with the embedding model "${model}" (${dim} numbers per fact), but the current one is "${embedModel}" (${embedDim}). Switch back to the first model, or export the facts and re-embed them into a new database.`,
      );
    }
    this.#makeMessageVectors();
  }

  /** Not in the numbered files, because only here the length of the vectors is known. */
  #makeMessageVectors(): void {
    this.#db.exec(`create virtual table if not exists message_vectors using vec0(
      num integer primary key, scope text partition key, session text,
      embedding float[${Math.trunc(this.#dim)}] distance_metric=cosine)`);
  }

  #transaction<T>(work: () => T): T {
    this.#db.exec("begin immediate");
    try {
      const result = work();
      this.#db.exec("commit");
      return result;
    } catch (error) {
      if (this.#db.isTransaction) this.#db.exec("rollback");
      throw error;
    }
  }

  #all(sql: string, ...values: SQLInputValue[]): Row[] {
    return this.#db.prepare(sql).all(...values) as Row[];
  }

  #get(sql: string, ...values: SQLInputValue[]): Row | undefined {
    return this.#db.prepare(sql).get(...values) as Row | undefined;
  }

  #run(sql: string, ...values: SQLInputValue[]): number {
    return Number(this.#db.prepare(sql).run(...values).changes);
  }

  #bytes(vector: Float32Array): Uint8Array {
    if (vector.length !== this.#dim) {
      throw new StoreError(`Expected a vector of ${this.#dim} numbers, got ${vector.length}`);
    }
    if (!vector.every(Number.isFinite) || !vector.some((x) => x !== 0)) {
      throw new StoreError("The embedding model returned an unusable vector");
    }
    return new Uint8Array(vector.buffer, vector.byteOffset, vector.byteLength);
  }

  #insert(
    scope: Scope,
    session: string | null,
    fact: NewFact,
    replaces: string | null,
    vector: Uint8Array,
  ) {
    const now = this.#now();
    const id = uuidv7(now);
    const row = this.#get(
      `insert into facts (id, owner, namespace, session, subject, body, same_key, kind, replaces, origin, created_at)
       values (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) returning num`,
      id,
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
    );
    const num = BigInt(Number(row?.num));
    this.#run(
      "insert into vectors (num, scope, session, state, embedding) values (?, ?, ?, ?, ?)",
      num,
      partition(scope),
      session ?? "",
      STATE.current,
      vector,
    );
    this.#addSources(scope, num, fact.sources ?? []);
    const saved = this.#get(`select ${FACT} from facts f where num = ?`, num);
    return toFact(saved as Row);
  }

  #addSources(scope: Scope, factNum: bigint, messageIds: string[]): void {
    for (const id of messageIds) {
      this.#run(
        `insert or ignore into fact_sources
         select ?, num from messages where id = ? and owner = ? and namespace = ?`,
        factNum,
        id,
        scope.owner,
        scope.namespace,
      );
    }
  }

  #hideSources(scope: Scope, factNum: number): void {
    this.#run(
      `update messages set hidden = 1 where owner = ? and namespace = ?
       and num in (select message_num from fact_sources where fact_num = ?)`,
      scope.owner,
      scope.namespace,
      factNum,
    );
  }

  async addSources(scope: Scope, factId: string, messageIds: string[]): Promise<void> {
    this.#transaction(() => {
      const fact = this.#get(
        "select num, state from facts where id = ? and owner = ? and namespace = ?",
        factId,
        scope.owner,
        scope.namespace,
      );
      if (!fact) return;
      this.#addSources(scope, BigInt(Number(fact.num)), messageIds);
      if (fact.state === "forgotten") this.#hideSources(scope, Number(fact.num));
    });
  }

  async saidAt(scope: Scope, ids: string[]): Promise<Record<string, string>> {
    const rows = this.#all(
      `select f.id, coalesce(max(m.at), f.created_at) as said from json_each(?) s
       cross join facts f on f.id = s.value
       left join fact_sources fs on fs.fact_num = f.num
       left join messages m on m.num = fs.message_num
       where ${IN_SCOPE} group by f.id`,
      JSON.stringify(ids),
      ...inScope(scope),
    );
    return Object.fromEntries(rows.map((row) => [String(row.id), String(row.said)]));
  }

  async findForgotten(scope: Scope, subject: string, body: string): Promise<Fact | null> {
    if (this.#same(scope, subject, body)) return null;
    const row = this.#get(
      `select ${FACT} from facts f where f.same_key = ? and f.state = 'forgotten'
       and f.owner = ? and f.namespace = ? order by f.forgotten_at desc, f.num desc limit 1`,
      sameKey(subject, body),
      scope.owner,
      scope.namespace,
    );
    return row ? toFact(row) : null;
  }

  async addFact(scope: Scope, fact: NewFact, vector: Float32Array): Promise<Fact> {
    const bytes = this.#bytes(vector);
    return this.#transaction(() => this.#insert(scope, scope.session ?? null, fact, null, bytes));
  }

  async addFactOnce(
    scope: Scope,
    fact: NewFact,
    vector: Float32Array,
  ): Promise<{ fact: Fact; duplicate: boolean }> {
    const bytes = this.#bytes(vector);
    return this.#transaction(() => {
      const same = this.#same(scope, fact.subject, fact.body);
      if (same) return { fact: same, duplicate: true };
      return {
        fact: this.#insert(scope, scope.session ?? null, fact, null, bytes),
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
    const bytes = this.#bytes(vector);
    return this.#transaction(() => {
      const old = this.#get(
        `select f.num, f.state, f.session from facts f where f.id = ? and ${IN_SCOPE}`,
        oldId,
        ...inScope(scope),
      );
      if (old?.state === "replaced") {
        const latest = this.#latest(scope, oldId);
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
      this.#setState(Number(old.num), "replaced");
      const joined = this.#join(scope, old.session as string | null, fact, oldId);
      return joined ?? this.#insert(scope, old.session as string | null, fact, oldId, bytes);
    });
  }

  /** Follows corrections forward to the current fact, if there still is one. */
  #latest(scope: Scope, id: string): string | undefined {
    const row = this.#get(
      `with recursive newer (id, state) as (
         select id, state from facts where replaces = ?1 and owner = ?2 and namespace = ?3
         union
         select f.id, f.state from facts f join newer n on f.replaces = n.id
         where f.owner = ?2 and f.namespace = ?3
       ) select id from newer where state = 'current'`,
      id,
      scope.owner,
      scope.namespace,
    );
    return row ? String(row.id) : undefined;
  }

  #setState(num: number, state: FactState): void {
    this.#run("update facts set state = ? where num = ?", state, num);
    this.#run("update vectors set state = ? where num = ?", STATE[state], BigInt(num));
  }

  async findSame(scope: Scope, subject: string, body: string): Promise<Fact | null> {
    return this.#same(scope, subject, body);
  }

  /** If the corrected words are already stored, that fact takes over the history instead of a double. */
  #join(scope: Scope, session: string | null, fact: NewFact, oldId: string): Fact | undefined {
    const row = this.#get(
      `select f.num, f.id from facts f where f.same_key = ? and f.state = 'current'
       and f.session is ? and f.owner = ? and f.namespace = ? limit 1`,
      sameKey(fact.subject, fact.body),
      session,
      scope.owner,
      scope.namespace,
    );
    if (!row) return undefined;
    // Both histories end here, so the one being corrected goes behind the oldest entry of the other.
    // They cannot overlap: a fact is replaced only once.
    this.#run(
      `with recursive older (id, replaces) as (
         select id, replaces from facts where id = ?1 and owner = ?2 and namespace = ?3
         union
         select f.id, f.replaces from facts f join older o on f.id = o.replaces
         where f.owner = ?2 and f.namespace = ?3
       ) update facts set replaces = ?4 where id = (select id from older where replaces is null)`,
      String(row.id),
      scope.owner,
      scope.namespace,
      oldId,
    );
    this.#addSources(scope, BigInt(Number(row.num)), fact.sources ?? []);
    const saved = this.#get(`select ${FACT} from facts f where num = ?`, Number(row.num));
    return toFact(saved as Row);
  }

  #same(scope: Scope, subject: string, body: string): Fact | null {
    const row = this.#get(
      `select ${FACT} from facts f where f.same_key = ? and f.state = 'current' and ${IN_SCOPE} limit 1`,
      sameKey(subject, body),
      ...inScope(scope),
    );
    return row ? toFact(row) : null;
  }

  async findFact(scope: Scope, id: string): Promise<Fact | null> {
    const row = this.#get(
      `select ${FACT} from facts f where f.id = ? and f.owner = ? and f.namespace = ?`,
      id,
      scope.owner,
      scope.namespace,
    );
    return row ? toFact(row) : null;
  }

  async forgetPart(
    scope: Scope,
    id: string,
    why: ForgetReason,
    keep: string,
    vector: Float32Array,
  ): Promise<Fact | null> {
    const bytes = this.#bytes(vector);
    const old = await this.findFact(scope, id);
    return this.#transaction(() => {
      const gone = old ? this.#forget(scope, id, why, "current") : [];
      if (!old || gone.length === 0) return null;
      const { subject, kind, session } = old;
      const { owner, namespace } = scope;
      const home = session === null ? { owner, namespace } : { owner, namespace, session };
      const part: NewFact = { subject, body: keep, kind, origin: "stated" };
      const kept =
        this.#same(home, subject, keep) ?? this.#insert(home, session, part, null, bytes);
      this.#quiet(scope, gone);
      return kept;
    });
  }

  async forgetFact(scope: Scope, id: string, why: ForgetReason): Promise<boolean> {
    return this.#transaction(() => {
      const gone = this.#forget(scope, id, why);
      this.#quiet(scope, gone);
      return gone.length > 0;
    });
  }

  /** Marks messages with a word that only these forgotten facts use, or with all that one of them says. */
  #quiet(scope: Scope, nums: number[]): void {
    const { owner, namespace } = scope;
    const facts = this.#all(
      `select f.subject, f.body from json_each(?) s cross join facts f on f.num = s.value
       where f.owner = ? and f.namespace = ?`,
      JSON.stringify(nums),
      owner,
      namespace,
    );
    for (const { body } of facts) {
      const all = searchTerms(String(body));
      if (all.length === 0) continue;
      this.#run(
        `update messages set quiet = 1 where owner = ? and namespace = ? and quiet = 0
           and num in (select rowid from messages_fts where messages_fts match ?)`,
        owner,
        namespace,
        all.map((term) => `"${term}"`).join(" AND "),
      );
    }
    for (const term of new Set(facts.flatMap((f) => searchTerms(`${f.subject} ${f.body}`)))) {
      const match = `"${term}"`;
      this.#run(
        `update messages set quiet = 1 where owner = ? and namespace = ? and quiet = 0
           and num in (select rowid from messages_fts where messages_fts match ?)
           and not exists (
             select 1 from facts_fts join facts f on f.num = facts_fts.rowid
             where facts_fts match ? and f.owner = ? and f.namespace = ? and f.state = 'current'
           )`,
        owner,
        namespace,
        match,
        match,
        owner,
        namespace,
      );
    }
  }

  /** Returns the facts that are forgotten now. With `only`, facts in another state are left alone. */
  #forget(scope: Scope, id: string, why: ForgetReason, only?: FactState): number[] {
    const target = this.#get(
      "select num, state from facts where id = ? and owner = ? and namespace = ?",
      id,
      scope.owner,
      scope.namespace,
    );
    if (!target || target.state === "forgotten") return [];
    if (only !== undefined && target.state !== only) return [];
    const nums =
      why === "wrong"
        ? [Number(target.num)]
        : this.#all(
            `with recursive older (num, replaces) as (
                 select num, replaces from facts where id = ?1 and owner = ?2 and namespace = ?3
                 union
                 select f.num, f.replaces from facts f join older o on f.id = o.replaces
                 where f.owner = ?2 and f.namespace = ?3
               ) select num from older`,
            id,
            scope.owner,
            scope.namespace,
          ).map((row) => Number(row.num));
    // The same words can be stored a second time as something outdated. They have to go as well.
    const copies = this.#all(
      `select num from facts where owner = ? and namespace = ? and state = 'replaced'
         and same_key in (select same_key from facts where num in (select value from json_each(?)))`,
      scope.owner,
      scope.namespace,
      JSON.stringify(nums),
    ).map((row) => Number(row.num));
    const at = new Date(this.#now()).toISOString();
    const gone = [...new Set([...nums, ...copies])];
    for (const num of gone) {
      this.#setState(num, "forgotten");
      this.#run(
        `update facts set forgotten_at = coalesce(forgotten_at, ?), forgotten_why = coalesce(forgotten_why, ?)
           where num = ?`,
        at,
        why,
        num,
      );
      this.#hideSources(scope, num);
    }
    return gone;
  }

  /** Deleting a vector only marks its slot as free, so it is overwritten first. */
  #wipeVector(table: "vectors" | "message_vectors", num: bigint): void {
    this.#run(
      `update ${table} set embedding = ? where num = ?`,
      new Uint8Array(this.#dim * 4),
      num,
    );
    this.#run(`delete from ${table} where num = ?`, num);
  }

  async purge(scope: Scope): Promise<number> {
    const { owner, namespace } = scope;
    const purged = this.#transaction(() => {
      const nums = this.#all(
        "select num from facts where owner = ? and namespace = ? and state = 'forgotten'",
        owner,
        namespace,
      ).map((row) => BigInt(Number(row.num)));
      const heard = this.#all(
        "select num from messages where owner = ? and namespace = ? and hidden = 1",
        owner,
        namespace,
      ).map((row) => BigInt(Number(row.num)));
      for (const num of heard) this.#wipeVector("message_vectors", num);
      this.#run(
        "delete from messages where owner = ? and namespace = ? and hidden = 1",
        owner,
        namespace,
      );
      for (const num of nums) {
        this.#wipeVector("vectors", num);
        this.#run("delete from facts where num = ?", num);
      }
      return nums.length;
    });
    // Even with nothing to delete: an earlier purge may have been interrupted before this step.
    wipeDeleted(this.#db);
    return purged;
  }

  async nearest(
    scope: Scope,
    vector: Float32Array,
    n: number,
    opts?: NearestOptions,
  ): Promise<Ranked[]> {
    const bytes = this.#bytes(vector);
    // vec0 has no "or", so shared facts and session facts are two searches.
    const sessions = scope.session === undefined ? [""] : ["", scope.session];
    const rows = sessions.flatMap((session) =>
      this.#all(
        `select num, distance from vectors where embedding match ? and k = ? and scope = ? and session = ?
         and state >= ? and state <= ?`,
        bytes,
        BigInt(n),
        partition(scope),
        session,
        opts?.onlyForgotten ? STATE.forgotten : STATE.current,
        opts?.onlyForgotten
          ? STATE.forgotten
          : opts?.includeReplaced
            ? STATE.replaced
            : STATE.current,
      ),
    );
    return rows
      .sort((a, b) => Number(a.distance) - Number(b.distance) || Number(a.num) - Number(b.num))
      .slice(0, n)
      .map((row) => ({
        id: String(this.#get("select id from facts where num = ?", Number(row.num))?.id),
        score: 1 - Number(row.distance),
      }));
  }

  async keyword(scope: Scope, query: string, n: number, opts?: SearchOptions): Promise<Ranked[]> {
    const match = ftsQuery(query);
    if (!match) return [];
    return this.#all(
      `select f.id, bm25(facts_fts) as rank from facts_fts join facts f on f.num = facts_fts.rowid
       where facts_fts match ? and ${IN_SCOPE} and ${states(opts)} order by rank, f.num limit ?`,
      match,
      ...inScope(scope),
      n,
    ).map((row) => ({ id: String(row.id), score: -Number(row.rank) }));
  }

  async linked(scope: Scope, ids: string[], n: number, opts?: SearchOptions): Promise<Ranked[]> {
    const rows = this.#all(
      `select f.id, min(s.key) as seed from json_each(?) s
       join links l on l.from_fact = s.value or l.to_fact = s.value
       join facts f on f.id = iif(l.from_fact = s.value, l.to_fact, l.from_fact)
       where ${IN_SCOPE} and ${states(opts)} group by f.id order by seed, f.num limit ?`,
      JSON.stringify(ids),
      ...inScope(scope),
      n,
    );
    return rows.map((row) => ({ id: String(row.id), score: 1 / (1 + Number(row.seed)) }));
  }

  async facts(scope: Scope, ids: string[], opts?: { includeAll?: boolean }): Promise<Fact[]> {
    return this.#all(
      `select ${FACT} from json_each(?) s cross join facts f on f.id = s.value
       where ${IN_SCOPE} ${opts?.includeAll ? "" : "and f.state = 'current'"} order by s.key`,
      JSON.stringify([...new Set(ids)]),
      ...inScope(scope),
    ).map(toFact);
  }

  async addLinks(scope: Scope, links: NewLink[]): Promise<number> {
    return this.#transaction(() => {
      let added = 0;
      for (const { from, to, label } of links) {
        const now = this.#now();
        const visible = this.#all(
          `select f.id from facts f where f.id in (?, ?) and f.state = 'current' and ${IN_SCOPE}`,
          from,
          to,
          ...inScope(scope),
        );
        if (visible.length !== 2) continue;
        added += this.#run(
          `insert or ignore into links (id, owner, namespace, from_fact, to_fact, label, created_at)
           values (?, ?, ?, ?, ?, ?, ?)`,
          uuidv7(now),
          scope.owner,
          scope.namespace,
          from,
          to,
          label,
          new Date(now).toISOString(),
        );
      }
      return added;
    });
  }

  async links(scope: Scope, opts?: ExportOptions): Promise<NewLink[]> {
    const shown = (f: string) =>
      opts?.audit
        ? ""
        : `and ${f}.state <> 'forgotten' and (${f}.session is null or ${f}.session = ?3)`;
    const values = [scope.owner, scope.namespace, ...(opts?.audit ? [] : [scope.session ?? null])];
    return this.#all(
      `select l.from_fact, l.to_fact, l.label from links l
       join facts a on a.id = l.from_fact join facts b on b.id = l.to_fact
       where l.owner = ?1 and l.namespace = ?2 ${shown("a")} ${shown("b")} order by l.id`,
      ...values,
    ).map((row) => ({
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
    return this.#transaction(() => {
      const now = this.#now();
      messages.forEach((message, position) => {
        this.#run(
          `insert or ignore into messages (id, owner, namespace, session, role, text, at, day, batch_key, position, hidden)
           values (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          uuidv7(now),
          scope.owner,
          scope.namespace,
          scope.session ?? null,
          message.role,
          message.text,
          message.at ?? new Date(now).toISOString(),
          message.day ?? null,
          batchKey,
          position,
          hide[position] ? 1 : 0,
        );
      });
      return this.#all(
        `select id, session, role, text, at, day from messages
         where owner = ? and namespace = ? and batch_key = ? order by position`,
        scope.owner,
        scope.namespace,
        batchKey,
      ).map(toMessage);
    });
  }

  async hidden(scope: Scope, messages: NewMessage[]): Promise<boolean[]> {
    return messages.map(
      ({ role, text, at }) =>
        this.#get(
          `select 1 as found from messages where owner = ? and namespace = ? and role = ? and text = ?
           and hidden = 1 and at = coalesce(?, at) limit 1`,
          scope.owner,
          scope.namespace,
          role,
          text,
          at ?? null,
        ) !== undefined,
    );
  }

  async heard(scope: Scope, ids: string[], opts?: SearchOptions): Promise<Record<string, Message>> {
    const { owner, namespace, session } = scope;
    const rows = this.#all(
      // "cross join" keeps this order. SQLite would otherwise start with all messages, which took a second.
      // Only the newest message counts, even if its words cannot be shown. An older one may say what was true
      // before: a conversation that is added late is linked to the fact that is true now.
      `select f.id as fact, m.id, m.session, m.role, m.text, m.at, m.day from json_each(?) s
       cross join facts f on f.id = s.value
       cross join fact_sources fs on fs.fact_num = f.num
       cross join messages m on m.num = fs.message_num
       where ${IN_SCOPE} and m.owner = ? and m.namespace = ? and (m.session is null or m.session = ?)
         and m.hidden = 0
         and not exists (
           select 1 from fact_sources later join messages l on l.num = later.message_num
           where later.fact_num = f.num and (l.at, l.num) > (m.at, m.num)
         )
         and not exists (
           select 1 from fact_sources other join facts o on o.num = other.fact_num
           where other.message_num = m.num
             and (o.state = 'forgotten' or (o.state = 'replaced' and not ?))
         )`,
      JSON.stringify(ids),
      ...inScope(scope),
      owner,
      namespace,
      session ?? null,
      opts?.includeReplaced ? 1 : 0,
    );
    return Object.fromEntries(rows.map((row) => [String(row.fact), toMessage(row)]));
  }

  async searchMessages(scope: Scope, query: string, n: number): Promise<Message[]> {
    const match = ftsQuery(query);
    if (!match) return [];
    return this.#all(
      `select f.id, f.session, f.role, f.text, f.at, f.day from messages_fts
       join messages f on f.num = messages_fts.rowid
       where messages_fts match ? and ${IN_SCOPE} and f.hidden = 0
       order by bm25(messages_fts), f.num limit ?`,
      match,
      ...inScope(scope),
      n,
    ).map(toMessage);
  }

  async indexMessages(scope: Scope, ids: string[], vectors: Float32Array[]): Promise<void> {
    const bytes = vectors.map((vector) => this.#bytes(vector));
    this.#transaction(() => {
      for (const [i, id] of ids.entries()) {
        const row = this.#get(
          `select num, session from messages where owner = ? and namespace = ? and id = ?
             and num not in (select num from message_vectors where scope = ?)`,
          scope.owner,
          scope.namespace,
          id,
          partition(scope),
        );
        const vector = bytes[i];
        if (!row || !vector) continue;
        this.#run(
          "insert into message_vectors (num, scope, session, embedding) values (?, ?, ?, ?)",
          BigInt(Number(row.num)),
          partition(scope),
          row.session === null ? "" : String(row.session),
          vector,
        );
      }
    });
  }

  async messagesByWords(
    scope: Scope,
    query: string,
    n: number,
    opts?: SearchOptions,
  ): Promise<Ranked[]> {
    const match = ftsQuery(query);
    if (!match) return [];
    return this.#all(
      `select f.id, -bm25(messages_fts) as score from messages_fts
       join messages f on f.num = messages_fts.rowid
       where messages_fts match ? and ${IN_SCOPE} and ${QUOTABLE}
       order by bm25(messages_fts), f.num limit ?`,
      match,
      ...inScope(scope),
      opts?.includeReplaced ? 1 : 0,
      n,
    ).map((row) => ({ id: String(row.id), score: Number(row.score) }));
  }

  async messagesByMeaning(
    scope: Scope,
    vector: Float32Array,
    n: number,
    opts?: SearchOptions,
  ): Promise<Ranked[]> {
    const bytes = this.#bytes(vector);
    const sessions = scope.session === undefined ? [""] : ["", scope.session];
    // The vectors do not know which messages may be quoted, so some more are fetched.
    const near = sessions.flatMap((session) =>
      this.#all(
        "select num, distance from message_vectors where embedding match ? and k = ? and scope = ? and session = ?",
        bytes,
        BigInt(2 * n),
        partition(scope),
        session,
      ),
    );
    // "cross join" for the same reason as in heard(): otherwise it reads every message.
    return this.#all(
      `select f.id, 1 - (v.value ->> 'distance') as score from json_each(?) v
       cross join messages f on f.num = v.value ->> 'num'
       where ${IN_SCOPE} and ${QUOTABLE} order by score desc, f.num limit ?`,
      JSON.stringify(near),
      ...inScope(scope),
      opts?.includeReplaced ? 1 : 0,
      n,
    ).map((row) => ({ id: String(row.id), score: Number(row.score) }));
  }

  async quotes(scope: Scope, ids: string[], opts?: SearchOptions): Promise<Quote[]> {
    const replaced = opts?.includeReplaced ? 1 : 0;
    const one = (where: string, ...values: SQLInputValue[]) =>
      this.#get(
        `select f.id, f.session, f.role, f.text, f.at, f.day, f.batch_key, f.position from messages f
         where ${IN_SCOPE} and ${where} and ${QUOTABLE}`,
        ...inScope(scope),
        ...values,
        replaced,
      );
    return [...new Set(ids)].flatMap((id) => {
      const row = one("f.id = ?", id);
      if (!row) return [];
      const reply = one(
        "f.batch_key = ? and f.position = ?",
        String(row.batch_key),
        Number(row.position) + 1,
      );
      return [{ message: toMessage(row), ...(reply ? { reply: toMessage(reply) } : {}) }];
    });
  }

  async batch(scope: Scope, key: string): Promise<SavedBatch | null> {
    const row = this.#get(
      "select added, replaced, links, digest, prompts from batches where owner = ? and namespace = ? and batch_key = ?",
      scope.owner,
      scope.namespace,
      key,
    );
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
    this.#run(
      `insert or replace into batches (owner, namespace, batch_key, added, replaced, links, digest, prompts, created_at)
       values (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      scope.owner,
      scope.namespace,
      key,
      result.added,
      result.replaced,
      result.links,
      result.digest,
      result.prompts,
      new Date(this.#now()).toISOString(),
    );
  }

  async exportAll(scope: Scope, opts?: ExportOptions): Promise<Fact[]> {
    const rows = opts?.audit
      ? this.#all(
          `select ${FACT} from facts f where f.owner = ? and f.namespace = ? order by f.num`,
          scope.owner,
          scope.namespace,
        )
      : this.#all(
          `select ${FACT} from facts f where ${IN_SCOPE} and f.state <> 'forgotten' order by f.num`,
          ...inScope(scope),
        );
    return rows.map(toFact);
  }
}

/** Each word becomes a quoted phrase, so nothing the user types can act as an operator. */
function ftsQuery(query: string): string {
  return searchTerms(query)
    .map((word) => `"${word}"`)
    .join(" OR ");
}

/** Runs the numbered .sql files that this database has not had yet. */
function migrate(db: DatabaseSync): void {
  const folder = new URL("./migrations/", import.meta.url);
  const files = readdirSync(folder)
    .filter((name) => name.endsWith(".sql"))
    .sort();
  const version = Number(db.prepare("pragma user_version").get()?.user_version);
  if (version > files.length) {
    throw new StoreError(
      "This database was made by a newer version of memlantern. Update memlantern to open it.",
    );
  }
  for (const [index, name] of files.entries()) {
    if (index < version) continue;
    db.exec(readFileSync(new URL(name, folder), "utf8"));
    db.exec(`pragma user_version = ${index + 1}`);
  }
}

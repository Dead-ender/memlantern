// S1: sqlite-vec in node:sqlite, filtered KNN. S2: FTS5 + bm25().
import { DatabaseSync } from "node:sqlite";
import * as sqliteVec from "sqlite-vec";

const DIM = 384;
const db = new DatabaseSync(":memory:", { allowExtension: true });
sqliteVec.load(db);
db.enableLoadExtension(false);
const versions = db.prepare("select sqlite_version() s, vec_version() v").get();
console.log("versions", versions);

db.exec(`create virtual table v using vec0(
  num integer primary key, scope text partition key, state text,
  embedding float[${DIM}] distance_metric=cosine)`);

let seed = 42;
const rand = () => {
  seed = (seed * 1103515245 + 12345) % 2147483648;
  return seed / 2147483648 - 0.5;
};
const vec = () => Float32Array.from({ length: DIM }, rand);
const bytes = (v: Float32Array) => new Uint8Array(v.buffer, v.byteOffset, v.byteLength);
const insert = db.prepare("insert into v(num, scope, state, embedding) values (?, ?, ?, ?)");
const query = vec();
const near = (amount: number) => query.map((x) => x + rand() * amount) as Float32Array;

// 1000 rows of "busy" sit much closer to the query than the 5 rows of "quiet".
db.exec("begin");
for (let i = 1; i <= 1000; i++) insert.run(BigInt(i), "busy", "current", bytes(near(0.05)));
for (let i = 1001; i <= 1005; i++) insert.run(BigInt(i), "quiet", "current", bytes(vec()));
insert.run(1006n, "quiet", "forgotten", bytes(query));
db.exec("commit");

const knn = db.prepare(
  "select num, distance from v where embedding match ? and k = 5 and scope = ? and state = 'current'",
);
const quiet = knn.all(bytes(query), "quiet").map((r) => Number(r.num));
console.log("quiet scope returns", quiet, "(expect 1001-1005 in any order, not 1006)");
const times: number[] = [];
for (let i = 0; i < 200; i++) {
  const t = performance.now();
  knn.all(bytes(query), "busy");
  times.push(performance.now() - t);
}
times.sort((a, b) => a - b);
console.log("knn over 1k: p50 ms", times[100]?.toFixed(3), "p95 ms", times[190]?.toFixed(3));

// Changing state in place, needed for replace and forget.
db.prepare("update v set state = 'forgotten' where num = ?").run(1001n);
console.log("after state update", knn.all(bytes(query), "quiet").length, "(expect 4)");

db.exec(`create table facts(num integer primary key, subject text, body text);
  create virtual table kw using fts5(subject, body, content='facts', content_rowid='num');
  create trigger facts_ai after insert on facts begin
    insert into kw(rowid, subject, body) values (new.num, new.subject, new.body); end;
  insert into facts(subject, body) values ('Tara','lives in Pune'), ('Ravi','drinks tea'),
    ('Mina','moved from Pune, visits Pune cafes'), ('Order','reference ZX-4417')`);
const kw = db.prepare(
  "select f.subject, bm25(kw) score from kw join facts f on f.num = kw.rowid where kw match ? order by score",
);
console.log(
  "bm25 'pune'",
  kw.all('"pune"').map((r) => r.subject),
);
console.log(
  "bm25 exact id",
  kw.all('"ZX-4417"').map((r) => r.subject),
);
const s1 = quiet.length === 5 && quiet.every((n) => n >= 1001 && n <= 1005);
console.log(s1 ? "S1 PASS" : "S1 FAIL");

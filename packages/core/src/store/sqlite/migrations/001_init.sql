create table meta (key text primary key, value text not null) strict;

create table facts (
  num integer primary key autoincrement,
  id text not null unique,
  owner text not null,
  namespace text not null,
  session text,
  subject text not null,
  body text not null,
  same_key text not null,
  kind text not null,
  state text not null default 'current' check (state in ('current', 'replaced', 'forgotten')),
  replaces text references facts (id) on delete set null,
  origin text not null,
  created_at text not null,
  forgotten_at text,
  forgotten_why text
) strict;
create index facts_scope on facts (owner, namespace, state);
create index facts_same on facts (owner, namespace, same_key);
create index facts_replaces on facts (replaces);

create table messages (
  num integer primary key autoincrement,
  id text not null unique,
  owner text not null,
  namespace text not null,
  session text,
  role text not null,
  text text not null,
  at text not null,
  batch_key text not null,
  position integer not null,
  hidden integer not null default 0,
  unique (owner, namespace, batch_key, position)
) strict;

create index messages_hidden on messages (owner, namespace, role, text) where hidden = 1;

create table fact_sources (
  fact_num integer not null references facts (num) on delete cascade,
  message_num integer not null references messages (num) on delete cascade,
  primary key (fact_num, message_num)
) strict, without rowid;
create index fact_sources_message on fact_sources (message_num);

create table links (
  id text primary key,
  owner text not null,
  namespace text not null,
  from_fact text not null references facts (id) on delete cascade,
  to_fact text not null references facts (id) on delete cascade,
  label text not null,
  created_at text not null,
  unique (from_fact, to_fact, label)
) strict;
create index links_to on links (to_fact);

create table batches (
  owner text not null,
  namespace text not null,
  batch_key text not null,
  added integer not null,
  replaced integer not null,
  links integer not null,
  digest text not null,
  prompts text not null,
  created_at text not null,
  primary key (owner, namespace, batch_key)
) strict;

-- Vowel signs (M*) are part of a word in Hindi and many other scripts.
create virtual table facts_fts using fts5 (
  subject, body, content = 'facts', content_rowid = 'num',
  tokenize = "porter unicode61 remove_diacritics 2 categories 'L* N* Co M*'"
);
insert into facts_fts (facts_fts, rank) values ('secure-delete', 1);
create trigger facts_fts_insert after insert on facts begin
  insert into facts_fts (rowid, subject, body) values (new.num, new.subject, new.body);
end;
create trigger facts_fts_delete after delete on facts begin
  insert into facts_fts (facts_fts, rowid, subject, body)
  values ('delete', old.num, old.subject, old.body);
end;

create virtual table messages_fts using fts5 (
  text, content = 'messages', content_rowid = 'num',
  tokenize = "porter unicode61 remove_diacritics 2 categories 'L* N* Co M*'"
);
insert into messages_fts (messages_fts, rank) values ('secure-delete', 1);
create trigger messages_fts_insert after insert on messages begin
  insert into messages_fts (rowid, text) values (new.num, new.text);
end;
create trigger messages_fts_delete after delete on messages begin
  insert into messages_fts (messages_fts, rowid, text) values ('delete', old.num, old.text);
end;

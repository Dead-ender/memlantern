-- Everything lives in its own schema, so that the other tables of the database are left alone.
-- Times are text in ISO format and compared as such (collation "C"), the same as in SQLite.

create table memlantern.facts (
  num bigint generated always as identity primary key,
  id text not null unique,
  owner text not null,
  namespace text not null,
  session text,
  subject text not null,
  body text not null,
  same_key text not null,
  kind text not null,
  state text not null default 'current' check (state in ('current', 'replaced', 'forgotten')),
  replaces text references memlantern.facts (id) on delete set null,
  origin text not null,
  created_at text collate "C" not null,
  forgotten_at text collate "C",
  forgotten_why text,
  words tsvector not null,
  size integer not null
);
create index facts_scope on memlantern.facts (owner, namespace, state);
-- A fact can be longer than an index entry may be.
create index facts_same on memlantern.facts (owner, namespace, md5(same_key));
create index facts_replaces on memlantern.facts (replaces);
create index facts_words on memlantern.facts using gin (words);

create table memlantern.messages (
  num bigint generated always as identity primary key,
  id text not null unique,
  owner text not null,
  namespace text not null,
  session text,
  role text not null,
  text text not null,
  at text collate "C" not null,
  batch_key text not null,
  position integer not null,
  hidden boolean not null default false,
  words tsvector not null,
  size integer not null,
  unique (owner, namespace, batch_key, position)
);
create index messages_hidden on memlantern.messages (owner, namespace, md5(text)) where hidden;
create index messages_words on memlantern.messages using gin (words);

create table memlantern.fact_sources (
  fact_num bigint not null references memlantern.facts (num) on delete cascade,
  message_num bigint not null references memlantern.messages (num) on delete cascade,
  primary key (fact_num, message_num)
);
create index fact_sources_message on memlantern.fact_sources (message_num);

create table memlantern.links (
  id text primary key,
  owner text not null,
  namespace text not null,
  from_fact text not null references memlantern.facts (id) on delete cascade,
  to_fact text not null references memlantern.facts (id) on delete cascade,
  label text not null,
  created_at text collate "C" not null,
  unique (from_fact, to_fact, label)
);
create index links_to on memlantern.links (to_fact);

create table memlantern.batches (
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
);

-- The stem of one word. Words that the dictionary drops ("the") stay as they are.
create function memlantern.stem(word text) returns text language sql immutable parallel safe as $$
  select coalesce((ts_lexize('pg_catalog.english_stem', word))[1], word)
$$;

-- Words in their order, ready for searching. The words are cut before they get here, because the parser of
-- Postgres cuts "ZX-4417" and Hindi words in the wrong places.
create function memlantern.to_words(list text[]) returns tsvector language sql immutable parallel safe as $$
  select coalesce(string_agg(quote_literal(memlantern.stem(word)) || ':' || least(place, 16383), ' '), '')::tsvector
  from unnest(list) with ordinality as w (word, place)
$$;

-- A search term. Several words are a phrase: "ZX-4417" is "zx" directly before "4417".
create function memlantern.to_term(list text[]) returns tsquery language sql immutable parallel safe as $$
  select string_agg(quote_literal(memlantern.stem(word)), ' <-> ' order by place)::tsquery
  from unnest(list) with ordinality as w (word, place)
$$;

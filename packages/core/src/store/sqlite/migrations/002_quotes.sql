-- Messages that mention something forgotten without being its source. `recall` never quotes them.
alter table messages add column quiet integer not null default 0;

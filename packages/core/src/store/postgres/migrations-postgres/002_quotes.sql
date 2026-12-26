-- Messages that mention something forgotten without being its source. `recall` never quotes them.
alter table memlantern.messages add column quiet boolean not null default false;

-- The date where the speaker was. "yesterday" is counted from it, and not from the date in UTC.
alter table messages add column day text;

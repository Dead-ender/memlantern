# Changelog

All notable changes to Memlantern. The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and versions
follow [Semantic Versioning](https://semver.org). Before 1.0, a minor version can change how something works.

## [Unreleased]

### Changed

- `recall`, `search_history` and `export` now also tell clients that they delete nothing and are safe to repeat.

## [0.1.1] - 2026-12-27

### Fixed

- Finding messages by meaning no longer reads all of them. With 12,000 learned messages the lookup went from 210 ms to 5 ms.
- Forgetting a fact no longer reads every stored fact.

## [0.1.0] - 2026-12-27

First public release.

### Added

- Six MCP tools: `remember`, `recall`, `forget`, `ingest`, `search_history` and `export`.
- Search by meaning and by words, with a small local model that takes a second look at the results.
- Corrections that keep the older fact as history.
- Storage in one SQLite file, or in Postgres with pgvector.
- `memlantern export` and `memlantern purge` on the command line.
- MCP over stdio and HTTP, with a separate memory for each access token.
- A public benchmark against two other memories, with its rules and all results.

[0.1.1]: https://www.npmjs.com/package/memlantern/v/0.1.1
[0.1.0]: https://www.npmjs.com/package/memlantern/v/0.1.0

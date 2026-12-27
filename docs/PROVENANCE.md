# Provenance

Every third-party piece used here, where it comes from and its licence. All other code, prompts, tests
and fixtures are written for this project from its own design and public documentation.

## Development tools (not shipped to users)

| Piece                 | Version | Source               | Licence           |
| --------------------- | ------- | -------------------- | ----------------- |
| Node.js               | 24      | nodejs.org           | MIT               |
| TypeScript            | 7.1.2   | npm `typescript`     | Apache-2.0        |
| Biome                 | 2.6.12  | npm `@biomejs/biome` | MIT OR Apache-2.0 |
| Vitest                | 5.1.2   | npm `vitest`         | MIT               |
| rolldown              | 1.6.0   | npm `rolldown`       | MIT               |
| Node type definitions | 24.19.5 | npm `@types/node`    | MIT               |

Indirect packages are pinned in the lock files. Most are MIT, Apache-2.0, ISC or BSD. The exceptions:
Lightning CSS (MPL-2.0, through Vitest) and libvips (LGPL-3.0-or-later, through transformers.js and
`sharp`). Both are used in development only: the build leaves them out. The built package includes the licence
texts of everything it bundles, in `THIRD_PARTY_NOTICES.txt`.

## Eval and spike dependencies (not shipped so far)

| Piece                  | Version | Source                                                    | Licence                   |
| ---------------------- | ------- | --------------------------------------------------------- | ------------------------- |
| Official memory server | 2.2.4   | npm `@modelcontextprotocol/server-memory`                 | MIT, moving to Apache-2.0 |
| Zod                    | 4.6.7   | npm `zod`                                                 | MIT                       |
| Mem0                   | 3.3.1   | npm `mem0ai`, isolated in `packages/evals/mem0`           | Apache-2.0                |
| PGlite, with pgvector  | 0.6.4   | npm `@electric-sql/pglite`, for tests only                | Apache-2.0, PostgreSQL    |
| Ollama                 | 0.40.25 | ollama release on GitHub, checksum and signature verified | MIT                       |

## Models

| Model                                                                        | Used for                           | Licence    |
| ---------------------------------------------------------------------------- | ---------------------------------- | ---------- |
| `Xenova/bge-small-en-v1.5` (from `BAAI/bge-small-en-v1.5`)                   | runtime embeddings                 | MIT        |
| `Xenova/ms-marco-MiniLM-L-6-v2` (from `cross-encoder/ms-marco-MiniLM-L6-v2`) | reranker                           | Apache-2.0 |
| `nomic-embed-text`                                                           | eval embeddings                    | Apache-2.0 |
| `qwen3.5:9b` (Ollama library)                                                | eval LLM: extraction, agent, judge | Apache-2.0 |

## Shipped dependencies

| Piece                          | Version                       | Source                          | Licence                                                                |
| ------------------------------ | ----------------------------- | ------------------------------- | ---------------------------------------------------------------------- |
| Zod                            | 4.6.7                         | npm `zod`                       | MIT                                                                    |
| OpenTelemetry API              | 1.10.0                        | npm `@opentelemetry/api`        | Apache-2.0                                                             |
| MCP TypeScript SDK             | 1.32.3                        | npm `@modelcontextprotocol/sdk` | MIT                                                                    |
| ONNX Runtime Web (WebAssembly) | 1.31.0-dev.20260914-8d85527a0 | npm `onnxruntime-web`           | MIT                                                                    |
| node-postgres (`pg`)           | 8.23.1                        | npm `pg` and its own packages   | MIT, ISC                                                               |
| OpenTelemetry SDK and exporter | 3.2.0, exporter 0.303.0       | npm `@opentelemetry/*`          | Apache-2.0                                                             |
| sqlite-vec                     | 0.1.9                         | npm `sqlite-vec`                | MIT OR Apache-2.0                                                      |
| transformers.js                | 4.3.2                         | npm `@huggingface/transformers` | Apache-2.0 (its `sharp` dependency includes LGPL-3.0-or-later libvips) |

## Datasets and algorithms

| Piece                         | Used for                     | Source                                                                    |
| ----------------------------- | ---------------------------- | ------------------------------------------------------------------------- |
| BM25                          | ranking words in Postgres    | Robertson and Zaragoza, 2009; implemented here from the published formula |
| Weighted sum of scaled scores | combining the search results | A common method; own implementation, shares chosen on LoCoMo questions    |
| LoCoMo                        | eval suite B, not included   | github.com/snap-research/locomo, CC BY-NC 4.0; Maharana et al., ACL 2024  |

## Pictures

The lettering in the banner is drawn from the typeface [Gabarito](https://github.com/naipefoundry/gabarito) (SIL Open Font License 1.1).
The lantern and the charts were made for this project.

The conversations, tasks and facts in `packages/evals/datasets` are invented for this project.

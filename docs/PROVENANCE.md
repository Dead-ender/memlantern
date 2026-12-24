# Provenance

Every third-party piece used here, where it comes from and its licence. All other code, prompts, tests
and fixtures are written for this project from `docs/PLAN.md` and public documentation.

## Development tools (not shipped to users)

| Piece                 | Version | Source               | Licence           |
| --------------------- | ------- | -------------------- | ----------------- |
| Node.js               | 24      | nodejs.org           | MIT               |
| TypeScript            | 7.1.2   | npm `typescript`     | Apache-2.0        |
| Biome                 | 2.6.12  | npm `@biomejs/biome` | MIT OR Apache-2.0 |
| Vitest                | 5.1.2   | npm `vitest`         | MIT               |
| Node type definitions | 24.19.5 | npm `@types/node`    | MIT               |

Indirect packages are pinned in `package-lock.json`. Their licences are MIT, Apache-2.0, ISC,
BSD-3-Clause and MPL-2.0. The MPL-2.0 ones are Lightning CSS, pulled in by Vitest. MPL-2.0 is
OSI-approved but not among the examples in PLAN.md section 2; it is a development tool only.

## Shipped dependencies

None yet.

## Datasets and algorithms

None yet.

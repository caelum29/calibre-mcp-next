---
status: accepted
date: 2026-11-27
---

# Code layout: groups inside layers, and instructions per layer

Decided with Artem in a grilling on 2026-11-27, after a research note on folder layout. By then
`src/domain/` held 47 files side by side, `src/tools/` mixed 8 tools with 8 helpers, and
`src/app/ports.ts` held every port plus some use-case types in 291 lines. The decision keeps the
layers of AGENTS.md and the Slice modules of
[ADR-0019](0019-use-cases-compose-through-ports-and-modules-follow-slices.md) and
[ADR-0021](0021-use-cases-are-bound-over-their-ports-in-the-slice-module.md) as they are, and only
adds structure inside each layer.

## Layers stay at the top of `src/`; each layer is split into groups

- **`src/tools/`** holds only `*.tool.ts` files at its root. What the tools import goes into
  `kit/` (input coercion, enum parameters, result builders, the `ToolResult` mirror). What the
  Nest modules import goes into `pipeline/` (the tool registry, the tool schemas, the safety-net
  filter, the `tool call` interceptor).
- **`src/domain/`** has one group per area of the GLOSSARY: `kernel/` (Result, error codes, JSON,
  token encoding and the Cursor format, one-line values), `library/`, `content-server/`, `book/`,
  `book-text/` (with `normalise/`), `outline/` (with `structure/`, which covers the Outline and Front
  matter), `reading/` (windows and their Cursor), `passages/`, `full-text/` (Calibre full-text
  search), `annotations/`, `notes/`, `diagnosis/` (Server log, Recent errors, the status report,
  Protocol era), `write/` and `widget/`. The kernel imports no group, since every group builds on it
  (#389).
- **`src/adapters/`** has one group per kind of port: `content-server/`, `converters/`, `storage/`,
  `log/`, `matching/` (stemmer, regex scanner) and `runtime/`.
- **`src/app/`** keeps its use-cases flat. `ports.ts` becomes `src/app/ports/<group>.ts`, one file
  per adapter group with the same name, so a port and its adapter are found by one name. A
  use-case's request and error types move into that use-case's file, as ADR-0021 already says.
- **`test/`** mirrors `src/` group by group, as it mirrors the layers today. `test/fakes/`,
  `test/catalog/` and `test/contracts/` stay where they are.

A group's root files are its interface; a group's nested folder (`book-text/normalise/`,
`outline/structure/`) is private to the group. Groups import each other's root files freely, within
the layer rules.

## Instructions for agents live with the layer they describe

`src/tools/`, `src/domain/`, `src/app/`, `src/adapters/` and `test/` each get an `AGENTS.md` with
the rules that apply only there, and a `CLAUDE.md` that holds the one line `@AGENTS.md`, as the
repository root does. Claude Code loads a subdirectory's `CLAUDE.md` when it first reads or edits a
file in that subdirectory, and reads `AGENTS.md` on its own only when no `CLAUDE.md` exists in the
working directory or above it ([Claude Code memory docs](https://code.claude.com/docs/en/memory),
read 2026-11-27). The root has a `CLAUDE.md`, so a layer's `AGENTS.md` without its `CLAUDE.md`
would never load. Other agents read the nearest `AGENTS.md` (agents.md). Groups get no
instruction files of their own. Rules that apply to one layer move out of the root AGENTS.md, which
keeps what changes behaviour on every task.

## Enforced by

`test/architecture.test.ts` gains two rules, each with a message that names the fix: a file
directly under `src/tools/` must be a `*.tool.ts`, and a file under
`src/<layer>/<group>/<folder>/` is imported only from inside `src/<layer>/<group>/`.
`test/agents-md.test.ts` also checks the nested `AGENTS.md` files: every `pnpm` command they name
exists, and each has its `CLAUDE.md` beside it. No new dependency: the rules live in our own
architecture test, not in dependency-cruiser.

## Order of work

The move is one mechanical PR with no logic changes. It comes after #102 (PR #121) and before #117,
#118, #120 and the Write slice (#31 to #36), so their new files start in the new places and no open
branch has to follow the move. The instruction files come in their own PR after the move, together
with #106.

## Considered

- **Slice folders at the top (`src/read/`, `src/write/`, `src/core/`), layers inside.** It matches
  Nest's feature-module convention and would let the architecture test hold Read and Write apart by
  folder. Rejected: the domain and the adapters are shared by every Slice, so a Slice folder would
  hold only tools and use-cases, and the layer rules, ADR-0019, ADR-0021 and the skills would all
  have to be rewritten for that. The Nest modules already keep Read and Write apart.
- **A folder per tool** (tool, use-case and report together). Rejected: shared domain code would
  still need a common home, and at 8 to 12 tools it adds depth without locality.
- **`.claude/rules/<layer>.md` with `paths:` globs** instead of instruction files in the folders.
  Rejected: the globs stop matching silently when a folder moves, and the rules would not reach
  agents other than Claude Code.
- **Tests beside the code** (`*.test.ts` next to each file). Rejected: ADR-0014 and ADR-0015, the
  fakes and the test tooling are built around `test/`, and the mirror already shows where a test
  belongs.
- **dependency-cruiser** for the privacy rule, as in the `setup-ts-deep-modules` skill. Rejected for
  now: the architecture test already resolves every import, and one more tool is one more config to
  keep in step.

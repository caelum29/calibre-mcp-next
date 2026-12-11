---
status: accepted
date: 2026-12-09
---

# The Content Server port stays one; its fake, contract, recording targets and adapter split by capability

Amended by [ADR-0048](0048-use-cases-name-the-content-server-methods-they-call.md): the last bullet of
Decision (narrowing with `Pick<ContentServer, …>` only when a use-case is edited anyway, with no
architecture test) is replaced; every use-case names the methods it calls and a test keeps it so.

Decided with Artem on 2026-12-09, grilling [#542](https://github.com/caelum29/calibre-mcp-next/issues/542).

The Content Server seam is where changes pile up. In the issue's count of the squash commits since
2026-11-25, the fake, the contract, the port, the adapter and `record-targets.ts` are the most
changed files after `AGENTS.md` and `GLOSSARY.md`, and the fake changes in about 70% of the
contract's PRs. Parallel sessions meet there: #504's only rebase conflict was an import line in
`fake-content-server.ts`. The cost shows when a capability is added (Curation, Semantic search).

## Decision

- **The `ContentServer` port and the `CONTENT_SERVER` token stay as they are**, one port, one token.
  No use-case changes its binding ([ADR-0019](0019-use-cases-compose-through-ports-and-modules-follow-slices.md),
  [ADR-0021](0021-use-cases-are-bound-over-their-ports-in-the-slice-module.md) hold).
- **The fake, the contract, `record-targets.ts` and the adapter are split into one part per
  capability.** The groups: Library (`libraryInfo`, `ftsEnabled`, `bookCount`, `customColumns`,
  `searchTerms`, `writeAccess`), Book records (`search`, `bookSummaries`, `book`), Book files
  (`coverThumbnail`, `dataFiles`, `formatFile`), Full text (`ftsSearch`, `ftsSnippets`),
  Annotations (`annotations`), Notes (`notes`, `note`), Categories (`categories`, `categoryItems`) and
  Metadata lookup (`lookupMetadata`). `searchTerms` is with Library because it reads the same
  `/interface-data/init?num=0` document as `customColumns`. Annotations and Notes are apart: the
  glossary has them as two terms, no use-case calls both, and the adapter already keeps them in
  separate files.
- **The fake stays one class** with the same `new FakeContentServer(options)`, composed of the
  per-capability parts over one shared in-memory state, so its 189 construction sites do not change
  and a read after a write still sees the write ([ADR-0025](0025-content-server-writes-own-port-sent-once.md)).
- **The adapter's capabilities are `…Over(transport)` builders**, as `fullTextOver` and
  `lookupMetadataOver` already are. What they share (`get`, `getJson`, `jsonOf`, `unreadable`,
  `invalidQuery`, and the `search` that Full text counts with) is in one place they import, not
  borrowed from the adapter's own object literal.
- **`docs/content-server-coverage.md` is not split.** It is organised by Calibre's source files, not
  by port method, and a row changes only when its verdict does.
- **`GLOSSARY.md` does not change.** "Capability" here is how the code is laid out, not a domain term.
- **A use-case may narrow its `server` with `Pick<ContentServer, …>`**, as the write use-cases do
  with `Pick<ContentServerWrites, …>`. It is done when the use-case is edited anyway; the type is the
  only enforcement, with no architecture test and no sweep.

## Order

Done now, as the first step, not after the Curation slice: three solo tickets, one after the other,
before #461 and #490. The test side is two tickets so that each fits one fresh context and each ends
with whole files split, never a half-split one: first the contract and `record-targets.ts`, then the
fake and its test. The third ticket splits the adapter and its test. All three change no behaviour:
the contract over the recordings ([ADR-0015](0015-content-server-tests-replay-recorded-responses.md))
and `pnpm check` are the proof.

## Considered

- **One port and token per capability** (option C of #542), as `ContentServerWrites` is. Deferred to
  [#547](https://github.com/caelum29/calibre-mcp-next/issues/547). It is the largest change; no
  use-case calls more than four methods, but `get-book` would inject three tokens; every new
  capability would add a token to `calibre-core.module.ts` and a binding to its Slice module, two
  shared files that parallel sessions would edit; and the fake would need a composing factory to keep
  its construction sites. A and C split the fake, the contract and the recording targets the same
  way, so C adds only the port and token on top and can follow later.
- **Named interfaces per capability under one token** (option B). Not taken as a step of its own: the
  `Pick` form gives a use-case the same narrow view with no new names to keep.

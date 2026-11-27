---
status: accepted
date: 2026-11-25
---

# Port old domain modules with their tests as characterization tests

[ADR-0001](0001-port-by-vertical-slices.md) ports the Old server's `src/domain/` and `src/semantic/`
with their tests. This ADR fixes how.

- **When:** module by module, in the ticket whose Slice first needs the module, not in one PR up
  front, so no unused code is carried in.
- **First commit:** the old module and its old tests with only the changes this repository's formatter
  and linter require (import paths, names the linter forces, `String.raw`, guards for non-null
  assertions, options objects or file splits for the lint limits), with the tests green and no
  assertion changed. The pre-commit hook refuses lint errors and the lint config refuses blanket
  disables, so a byte-for-byte copy cannot be committed. The old tests are characterization tests:
  they pin today's behaviour, so an agent that "fixes" a quirk it reads as a bug is caught.
- **Proof:** `pnpm port:check --old <old-checkout-or-git-url>@<sha> <old-path>[=<new-path>] …`
  (`scripts/port-check.mjs`) lists every `expect`/`assert` statement of the old tests that the
  ported tests lack, compared as tokens, so reformatting, quote style, trailing commas, arrow
  parens, `String.raw` and changed imports do not count. A directory maps all its `*.test.*` files;
  `--new <rev>` reads the ported tests at a commit instead of the working tree. The porting PR pastes
  its output; a line it still lists (a call site changed for a lint limit) is explained there.
- **Then:** adapt the module to this repository (no `node:` imports in `src/domain/`, `Result` values
  for expected failures per [ADR-0016](0016-expected-failures-are-result-values.md), Glossary names).
  An old test changes only on purpose, and the commit says why.

The Old server's other tests are not copied. Its `test/calibre/` and `test/app/` tests hold what the
Content Server really returns; their cases become examples for the adapter contract suite
([ADR-0015](0015-content-server-tests-replay-recorded-responses.md)). Its `test/tools/` and
`test/integration/` tests are bound to old tools and `calibredb`; many carry an old issue number in
their name, so a ticket for a new tool lists the matching old tests and turns their cases into its
Seams under test examples ([ADR-0014](0014-test-first-at-seams-agreed-in-the-ticket.md)).

## Considered

- Port the whole domain in one PR first. Faster to start, but it brings in code no Slice may need.
- Copy byte for byte, then lint-fix in a second commit (the first wording of this ADR). The pre-commit
  hook refuses the first commit, and a blanket `oxlint-disable` header is refused by lint, so the
  structure/ port (#22) diffed its `expect` lines by hand instead (#101).

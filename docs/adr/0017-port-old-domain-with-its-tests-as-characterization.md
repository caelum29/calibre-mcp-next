---
status: accepted
date: 2026-11-25
---

# Port old domain modules with their tests as characterization tests

[ADR-0001](0001-port-by-vertical-slices.md) ports the Old server's `src/domain/` and `src/semantic/`
with their tests. This ADR fixes how.

- **When:** module by module, in the ticket whose Slice first needs the module, not in one PR up
  front, so no unused code is carried in.
- **First commit:** the old module and its old tests, copied unchanged, with the tests green. They are
  characterization tests: they pin today's behaviour, so an agent that "fixes" a quirk it reads as a
  bug is caught.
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

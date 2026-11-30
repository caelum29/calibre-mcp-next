---
status: accepted
date: 2026-11-30
---

# Mutation runs skip static mutants

Amends [ADR-0030](0030-mutation-runs-are-fresh-on-the-changed-lines.md). Decided with Artem in
retro 11 (2026-11-30, finding 4). ADR-0018's policy is unchanged: `pnpm mutate` reports and never
gates.

## Decision

`stryker.config.json` sets `"ignoreStatic": true`. Stryker marks a static mutant `Ignored` and does
not run it, so `pnpm mutate` no longer lists it among the survivors.

A static mutant changes code that runs only while a module loads: a top-level constant, a regular
expression, or the object literal of a Nest `@Module`. Stryker cannot tie that code to the tests
that cover it, so it reloads the module graph and runs the whole suite for each such mutant. A
mutant that is also covered by a test at run time (a hybrid) still runs, against those tests only.

Why: in [#32](https://github.com/caelum29/calibre-mcp-next/issues/32) Stryker reported
"39 static mutants (6% of total) that are estimated to take 54% of the time running the tests" on
each of four runs, about 6 of the session's 39 minutes. Most of the survivors were module wiring
(`WRITE_PORTS` → `[]`, `@Module` literals), which the session explained by hand one by one. Wiring
is checked by the e2e test and the module tests, which fail when a provider or port is missing.

Cost: a mutation of a top-level rule table or regular expression goes unchecked. Such values are
usually exercised by the tests of the functions that read them; when one matters, move it into a
function or test it directly.

## Considered

- **Run static mutants but list them apart** ("static, report only") in `pnpm mutate`. Rejected:
  it keeps the run time, which is the larger cost.
- **Mutate fewer files** with `ignorePatterns` for `*.module.ts`. Rejected: static mutants also sit
  in domain and tool files, and a module file can hold logic worth mutating.

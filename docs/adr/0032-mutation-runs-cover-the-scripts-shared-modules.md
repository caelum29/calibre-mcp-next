---
status: accepted
date: 2026-11-30
---

# Mutation runs cover the scripts' shared modules

Amends [ADR-0030](0030-mutation-runs-are-fresh-on-the-changed-lines.md), which says that with no
`--mutate`, `pnpm mutate` mutates the `src/` `.ts` lines a branch changes. Decided in retro 11
(2026-11-30, [#228](https://github.com/caelum29/calibre-mcp-next/issues/228)). ADR-0018's policy is
unchanged: `pnpm mutate` reports and never gates.

## Decision

With no `--mutate`, `pnpm mutate` mutates the changed lines of two scopes: `src/**/*.ts` and
`scripts/lib/**/*.mjs`, committed, uncommitted and untracked, with ADR-0030's rules for moved files
and Timeout re-runs. `stryker.config.json` lists both globs in `mutate`. The scope is one list in
`scripts/lib/changed-lines.mjs`, which `branchLines` filters by; its tests run without git and
hold the list to the `stryker.config.json` globs.

Still out: the `scripts/*.mjs` entry points and test files. An entry point drives git and child
processes around its `scripts/lib/` module, and the tests that reach it (`*-cli.test.ts`) spawn it
as a process, where Stryker cannot see which test covers a mutant.

Why: `scripts/lib/` holds the checks CI and the agents rely on (`pr-body-check`, `frozen-check`,
`changed-lines`, `stryker-run`), each with tests under `test/scripts/`. A branch that changed only
those files got "nothing to mutate". In [#212](https://github.com/caelum29/calibre-mcp-next/issues/212)
and [#213](https://github.com/caelum29/calibre-mcp-next/issues/213) each session had to remember
`pnpm mutate --mutate scripts/lib/…` by hand; PR
[#219](https://github.com/caelum29/calibre-mcp-next/pull/219) ran 108 mutants that way and found a
survivor.

Cost: a branch that touches `scripts/lib/` runs more mutants. Each runs only the tests that cover
it, and for `scripts/lib/` those are the `test/scripts/` suites, small and fast next to the use-case
suites.

## Considered

- **Mutate all of `scripts/`.** Rejected: an entry point's tests run it as a child process, so its
  mutants would come back as NoCoverage noise. The logic worth mutating lives in `scripts/lib/`,
  where the tests import it.
- **Keep `--mutate` for scripts.** Rejected: it relies on the author remembering, and two of five
  sessions in retro 11 had to.

---
status: accepted
date: 2026-11-25
---

# Quality gates beyond coverage: properties and mutation testing

Amended by [ADR-0030](0030-mutation-runs-are-fresh-on-the-changed-lines.md): `pnpm mutate` runs
fresh on the lines a branch changes, and the CI gate uses incremental mode only with a file of its own.

Amended by [ADR-0036](0036-mutation-testing-is-a-signal-never-a-gate.md): the CI gate is cancelled,
so the gate the line above refers to will not be built.

Coverage says a line ran; it does not say a test would notice the line breaking. Agent-written tests
often pass while asserting little, and an agent given a number optimises the number (the testing course
in claude-code-mastery-v3, `research/course-ideas-delta.md` there). So:

- **The coverage ratchet stays** in `vitest.config.ts`: raise it, never lower it.
- **Property-based tests (fast-check)** where a property is obvious and cheap to state: normalising
  normalised text changes nothing, a Cursor survives encoding and decoding, an ISBN checksum accepts
  what it generates. They add to example tests; they do not replace them (`concepts/property-based-testing.md`
  in claude-code-mastery-v3).
- **Mutation testing (StrykerJS) as a report during the Read Slice.** `pnpm mutate`
  ([#46](https://github.com/caelum29/calibre-mcp-next/issues/46)) runs Stryker locally in incremental
  mode on the `src/` files a branch changes, and exits 0 whatever the score. Before a PR, the
  implementer reads the surviving mutants and either adds a test that kills one or marks it equivalent
  with a reason. CI does not gate on a mutation score during the Read Slice.
- **After the Read Slice, a CI gate on changed lines.** Once the Read Slice is done, CI runs Stryker
  in incremental mode on the lines a PR changes and fails below a mutation score of about 90% (not
  100%, because equivalent mutants make 100% unreachable). Both testing courses collected for
  claude-code-mastery-v3 gate this way (javascript.ninja "На уровень выше" block; AI Agent Engineer
  lesson 3.6); the report-only start keeps the first Slice fast while the code base is young. The
  ticket that adds the gate sets the exact threshold from the scores seen during the Read Slice.

`@stryker-mutator/vitest-runner` 10.1.1 runs on the Vitest 5.1.0 this repository uses (checked
2026-11-26). Stryker core 10.1.1 does not run on TypeScript 7 as is: it rewrites `tsconfig.json`
with a JavaScript API that TypeScript 7 lacks (`ts.parseConfigFileTextToJson is not a function`),
so `stryker.config.json` points `tsconfigFile` at no file. Remove that once Stryker supports
TypeScript 7, or if `tsconfig.json` gains `extends` or `references`.

## Considered

- A mutation score threshold in CI from the first ticket. Stronger, but slow and costly while the code
  base is young; adopted after the Read Slice instead (decided with Artem, 2026-11-25).
- Report only, with no gate ever. Rejected: a report an agent can skip is a written rule, not a check.
- Coverage only. Rejected for the reason above.

---
status: accepted
date: 2026-11-25
---

# Quality gates beyond coverage: properties and a mutation report

Coverage says a line ran; it does not say a test would notice the line breaking. Agent-written tests
often pass while asserting little, and an agent given a number optimises the number (the testing course
in claude-code-mastery-v3, `research/course-ideas-delta.md` there). So:

- **The coverage ratchet stays** in `vitest.config.ts`: raise it, never lower it.
- **Property-based tests (fast-check)** where a property is obvious and cheap to state: normalising
  normalised text changes nothing, a Cursor survives encoding and decoding, an ISBN checksum accepts
  what it generates. They add to example tests; they do not replace them (`concepts/property-based-testing.md`
  in claude-code-mastery-v3).
- **Mutation testing (StrykerJS) as a report, not a threshold.** `pnpm mutate` runs Stryker locally in
  incremental mode on the files a branch changes. Before a PR, the implementer reads the surviving
  mutants and either adds a test that kills one or marks it equivalent with a reason. CI does not gate
  on a mutation score.

`@stryker-mutator/vitest-runner` 10.1.1 declares `vitest >=2.0.0` as its peer; whether it runs on the
Vitest 5 this repository uses is unconfirmed. The ticket that adds `pnpm mutate` checks it, and if it
does not run, records mutation testing as deferred here.

## Considered

- A mutation score threshold in CI (about 90%, since equivalent mutants make 100% unreachable).
  Stronger, but slow and costly while the code base is young. Revisit after the Read Slice.
- Coverage only. Rejected for the reason above.

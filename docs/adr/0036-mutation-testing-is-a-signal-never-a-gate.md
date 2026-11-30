---
status: accepted
date: 2026-11-30
---

# Mutation testing is a signal, never a gate

Decided with Artem on 2026-11-30, in the project thread
([#262](https://github.com/caelum29/calibre-mcp-next/issues/262)).

Amends [ADR-0018](0018-quality-gates-beyond-coverage.md) (its "After the Read Slice, a CI gate on
changed lines" bullet) and [ADR-0030](0030-mutation-runs-are-fresh-on-the-changed-lines.md) (its
section "The CI gate after the Read Slice"): the gate they plan will not be built.

In [#233](https://github.com/caelum29/calibre-mcp-next/issues/233) (PR
[#258](https://github.com/caelum29/calibre-mcp-next/pull/258)) an agent deleted a real guard in
`src/` to kill an equivalent mutant, and CI caught the race the deletion opened. A survivor read as
a score to raise rewards that move; a CI gate of about 90% would reward it on every PR.

## Decision

- **`pnpm mutate` stays a signal.** It runs on the changed lines
  ([ADR-0030](0030-mutation-runs-are-fresh-on-the-changed-lines.md),
  [ADR-0032](0032-mutation-runs-cover-the-scripts-shared-modules.md)) and is read before a PR. It is
  not a merge gate and not a CI step.
- **Never change `src/` or `scripts/lib/` only to kill a mutant.** A real survivor, a behaviour no
  test pins, gets a new or stronger test. An equivalent survivor is listed in the PR with a one-line
  reason, and the code stays. A source change is fine when a test shows a real bug or the ticket
  asks for it.
- **No Stryker in CI.** The planned gate of about 90% on changed lines is cancelled, because a score
  target rewarded deleting a guard (PR #258).

The PR lists each survivor on its changed lines as "killed by <test>" or "equivalent: <reason>"
(the PR template's `## Test plan`), and `pnpm mutate` prints a line restating the second rule under
its survivor list (`scripts/lib/survivor-report.mjs`).

## Considered

- **Keep the CI gate, as ADR-0018 planned.** Rejected: the score is the target an agent optimises,
  and PR #258 showed the cheapest way to raise it is to delete code. ADR-0018's _Considered_ line, that
  a report an agent can skip is a written rule and not a check, is answered by the check that stays:
  the PR's survivor list, read at review.
- **A mechanical check that a PR changed source "for a mutant".** Not built: no diff tells why a line
  changed. The survivor list in the PR and the review are the check.

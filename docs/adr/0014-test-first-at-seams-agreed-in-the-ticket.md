---
status: accepted
date: 2026-11-25
---

# Test first, at seams agreed in the ticket

Amended by [ADR-0057](0057-parity-is-the-old-servers-three-tiers-checked-on-ranked-lists.md):
`pnpm frozen:check` also guards the Baseline files of the retrieval eval.

Amended by [ADR-0062](0062-ordering-rules-are-pure-and-the-index-store-has-no-fake.md):
the Index store has no hand-written fake; use-case tests run on its real adapter in memory.

Amended by [ADR-0068](0068-a-delegated-ticket-merges-on-a-session-and-a-reviewer.md):
in a ticket labelled `delegated`, a reviewer may approve a changed RED line of kind 1 to 3.

Every change to `src/` is built test-first with the `tdd` skill (`.claude/skills/tdd/`): one failing
test, the least code that passes it, then the next test. Refactoring happens at review, not inside the
loop.

The `tdd` skill asks for the seams under test to be confirmed with the human before any test is
written. Asking that at the start of every ticket thread would stall the thread until Artem answers, so
the confirmation moves into the ticket: each ticket has a **Seams under test** section that names the
seams and gives two or three examples in "given … expect …" form. Artem approves the ticket, and that
approval is the confirmation. The implementer follows the section and asks only when it needs a seam
the ticket does not name. Examples come first from the Old server's tests for the same behaviour
([ADR-0017](0017-port-old-domain-with-its-tests-as-characterization.md)), so Artem reviews examples
rather than writes them.

This is the loop the testing course in claude-code-mastery-v3 describes (the human fixes the test as a
specification, the agent implements, mutation testing checks the tests before the PR:
`sources/javascriptninja-testing-in-the-age-of-agents.md`, `research/paid-courses-delta.md` §18 there).

## The RED commit freezes the test

Each cycle's failing test is committed on its own, before the code, as
`test(<scope>): failing test for #<n>` (one such commit per cycle, several per branch). That commit is
the specification: a line it adds to a test file (`*.test.*`, `*.contract.*`) must still be in that
file at HEAD when the PR merges. Lines compare trimmed with whitespace collapsed, so re-indenting
passes, but a line changed, removed, split or joined does not; a file git sees as renamed is the same
file; lines added after the RED commit are free to change. Adding lines (a missing setup step, a new
case) is always allowed.

When the RED commit was wrong (it guessed a fixture, it asserted the wrong value), a later commit may
change it, and says so: the PR body gets a `## Frozen-test exception` section that names each changed
test file and why, in a bullet that also holds `Approved by Artem <YYYY-MM-DD>: …` (#345). This applies
to renamed setup and tightened assertions too: the check does not judge whether a change weakens the
test, the reviewer does, from the reason given.

**When the approval comes** (Asked for in #724). A change to an `expect` call, from `expect` through its
last matcher, or one that adds `.skip`, `.only` or `.todo`, waits for Artem before its commit. Any other
change to a RED line (a fixture, a helper number) is committed with `Pending Artem: <why>` in its bullet
and waits before the merge instead: such fixes had stopped sessions mid-work in 7 of 39 PRs (retros 28
and 29), every one approved. `pnpm frozen:verdict` says which case a staged change is. A changed helper
that computes an expected value counts as outside `expect`; Artem accepted that and sees it before the
merge. The check and the merge stay refused while a bullet is pending.

`pnpm frozen:check` checks this locally against `origin/main`; the `Frozen tests` workflow runs it on
every PR, again when the PR body is edited (#100). RED commits are squashed on merge, so only the PR's
own commits can be checked. A PR with no RED commit (docs, CI, configuration) passes with a notice.

## Where tests go

| Seam                         | What it is                                                                                       | Doubles                                                                                                                      | Catches                                                                                                                  |
| ---------------------------- | ------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------ |
| Domain function              | a pure function in `src/domain/`                                                                 | none                                                                                                                         | logic, edge cases                                                                                                        |
| **Use-case** (the main seam) | a function or class in `src/app/`                                                                | hand-written in-memory fakes of the ports, in `test/fakes/`                                                                  | behaviour of a read or write path, failure handling                                                                      |
| Adapter contract             | an adapter in `src/adapters/`                                                                    | a local `node:http` server replaying recorded responses ([ADR-0015](0015-content-server-tests-replay-recorded-responses.md)) | URLs, headers, login, response parsing                                                                                   |
| Tool                         | one or two tests per tool through the in-memory MCP client (`connectStdio` in `test/helpers.ts`) | fakes of the ports                                                                                                           | input schema, text and `structuredContent` parity ([ADR-0010](0010-results-readable-in-both-channels.md)), error mapping |
| Process                      | `test/e2e/stdio.test.ts`, the spawned server                                                     | none                                                                                                                         | startup, stdout carries only JSON-RPC                                                                                    |

Most tests are use-case tests: they are fast, free of Nest and MCP, and survive refactoring because a
port is already a stable boundary. `vi.mock` of our own modules is not used; a double replaces a port,
never an internal collaborator. The Old server's tests lean on `vi.mock` (26 files), and they break
when the code is reorganised without a change in behaviour.

## Considered

- Test-first only for `src/domain/` and `src/app/`, test-after for adapters and tools. Rejected: the
  Content Server adapter is where the Old server's worst bugs were.
- Most tests at the tool seam. Rejected as the default: every test carries Nest and the protocol, runs
  slower, and fails with less readable output.

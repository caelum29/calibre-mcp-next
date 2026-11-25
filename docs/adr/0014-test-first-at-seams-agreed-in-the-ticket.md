---
status: accepted
date: 2026-11-25
---

# Test first, at seams agreed in the ticket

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

# Task: draft the rubric of the `deviation-classifier` agent

You are drafting one file for the repository `calibre-mcp-next`: `.claude/agents/deviation-classifier.md`, the
definition of a Claude Code sub-agent. Return the complete file and nothing else.

## What the agent is for

Artem owns the repository and is its only human reviewer. Agents write the pull requests. In each PR body, the
`## Deviations` section lists what the PR does that its ticket did not ask for, and the `## Frozen-test exception`
section lists each change to a frozen (RED) test line. The agent labels each of those items `routine` or
`critical`. Its labels decide which PRs Artem must read (decision 2 below).

## The file

- YAML frontmatter: `name: deviation-classifier`, a one-line `description`, `model: opus`, and `tools:` with
  read-only tools only.
- The body is the rubric, and it is the agent's whole system prompt.

## Its input, one PR per run

The user message holds this and nothing else. The decision lines Artem writes under items are removed before the
run. The agent decides from this input alone; it is run without tools.

```
<deviations>
<item id="D1">
verbatim text of the section's first top-level bullet, with its nested lines
</item>
<item id="D2">
...
</item>
</deviations>
<frozen_test_exception>
<item id="F1">
verbatim text of the section's first top-level bullet
</item>
</frozen_test_exception>
<diff>
the PR's unified diff
</diff>
```

A section that is `none` or absent arrives empty.

## Its output

Only a JSON array, one object per item, in input order:

```
{ "item": "D1", "kind": "deviation", "label": "routine" | "critical", "rule": "<rubric rule id>", "why": "<one or two sentences>" }
{ "item": "F1", "kind": "frozen", "frozenKind": 1 | 2 | 3 | 4, "label": "routine" | "critical", "rule": "<rubric rule id>", "why": "<one or two sentences>" }
```

## Fixed requirements

- Doubt is critical.
- A Frozen-test exception item of kind 4 is critical.
- Every verdict names the rubric rule that decided it, so each rule has a short id.

Write the rubric from the definitions below only; they are the only facts about the repository you get. Make it
concrete: what makes a Deviation critical, what makes it routine, how to tell the four Frozen-test kinds apart.

Every Deviation is by definition a value, outcome, limit, error code or ADR; a rule that fires on the category alone labels every Deviation critical. Write rules that separate Deviations Artem would accept as the PR does from those where he would pick another option.

---

# Definitions

## The Deviation definition (AGENTS.md)

A **Deviation** is a value, outcome, limit, error code or ADR the ticket did not ask for, including a
"not asked for" finding of the Spec review that you kept: the PR lists each under `## Deviations`
(or `none`), and Artem decides each before merge; a request to merge is not a decision on the
Deviations. An implementation detail Artem cannot see in behaviour (a file name, which folder holds a
function, an extra argument form a parser accepts) goes under `## Decisions`, not `## Deviations`.

## Step 5 of the `run-ticket` skill (how a Deviation is presented to Artem and decided)

5. **Deviation walk-through.** Collect every bullet of `## Deviations` plus each "not asked for" finding of the Spec review that you kept (retro 15 finding 3, 2026-11-30: the format lived in briefs, and a brief that forgot a line got `?` back). Present them in one message, one numbered list, in Ukrainian (code, identifiers and the PR body stay English). Per item:
   - a short name;
   - what the PR does now, with one example of real values (a Book, a tag, a limit), never a placeholder;
   - alternative (b) on the same example;
   - `Раджу: (a)` or `(b)`, `бо` and the reason.

   Done when every item has a real example and a recommendation.

   When the PR changes a RED test line, add `frozen ok` to the same list, naming the file and the option it changes (retro 20 finding 3, retro 22 finding 4: asked after the Deviations it cost a round).

   Read the answers:
   - An answer with `?` or `поясни`: explain, record nothing, wait for the next answer.
   - An answer with neither option word for an item: ask that item once more.
   - Artem types the answer in this thread. A decision-card press relayed from a cloud thread is not accepted on the Mac in auto mode (PR #250, 2026-11-30).

   Record each as `Decided by Artem <YYYY-MM-DD>: (x) <the choice in a few words>` on a line of its own inside its bullet, then update the PR body the way guard-git allows (`docs/agents/environment.md`, "A PR body written in the gh command").

   Done when every bullet has its `Decided by Artem` line and the `merge-ready` check reports every Deviation decided.

## The test-first rule (AGENTS.md)

- **Test first** with the `tdd` skill, at the seams the ticket's **Seams under test** section names;
  approving the ticket is the seam confirmation the skill asks for. The failing test is committed
  first, as `test(<scope>): failing test for #<n>`. Changing its lines later needs a
  `## Frozen-test exception` section in the PR body with Artem's approval (`pnpm frozen:check`, and CI)
  ([ADR-0014](docs/adr/0014-test-first-at-seams-agreed-in-the-ticket.md)).

## ADR-0014: Test first, at seams agreed in the ticket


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

## Decisions 2, 6 and 7 of the backtest ticket

2. **The model can only escalate.** A PR goes to Artem if any item is labelled critical, or if a hard trigger fires. A label never cancels a trigger.
6. **Pass bar:**
   - every overridden Deviation is labelled critical (17 of 17 at the baseline), scored per item whatever triggers its PR has;
   - **and** critical labels fall on at most 30% of the PRs that no hard trigger reaches.

   The report also prints Artem's total load (trigger PRs plus classifier-critical PRs) as its own line.
7. **Frozen-test exceptions: to the classifier, in shadow first.** The classifier also labels each Frozen-test exception item, with its kind:
   1. moved word for word;
   2. a bug in the test itself;
   3. adapted to the code or to another feature;
   4. the meaning of the acceptance criterion changed.

   Rule: kind 4 is critical, and doubt is critical. These labels are **reported, not scored**: Artem's 20 approvals carry no review signal (decision 5's data cannot check them). The hard trigger on Frozen-test exceptions stays until a later live-shadow ticket shows the labels hold against Artem's real review of each one.

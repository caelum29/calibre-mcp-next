---
status: accepted
date: 2027-01-02
---

# A delegated PR waits only for what the ticket cannot do without

Decided with Artem on 2027-01-02, in a grilling about the stop-list and the brake of ADR-0068.

Amends [ADR-0068](0068-a-delegated-ticket-merges-on-a-session-and-a-reviewer.md): this ADR replaces its parts
_The stop-list_ (with the limit that is free) and _The brake_, and adds to _Who decides_, _Looking back_ and
_Before the start_. The rest of it holds, the paragraph on RED lines too. Also amends, only in tickets labelled
`delegated`, [ADR-0008](0008-narrow-tools-for-host-tool-search.md) and
[ADR-0010](0010-results-readable-in-both-channels.md), on who decides an exception to a per-tool limit.

It takes effect when [#1017](https://github.com/caelum29/calibre-mcp-next/issues/1017) has changed the reviewer and
`run-ticket`. Delegated work still starts only when Artem says so; both happened on 2027-01-02.

Changed by Artem on 2027-01-02, after the trial: an exemption from a check that the ticket asks for no longer waits
for him.

## Context

The reviewer ran on 28 past PRs, all with Deviations (#1012, [the report](../delegation-replay/README.md)). By the
rules of ADR-0068, 20 of them would have waited for Artem, and two in a row stop all delegated work. It stopped 32 of
107 items: 17 by the stop-list, 15 because it disagreed. Artem had taken option (a) in 29 of those 32.

Three causes stand out. The rules on ADRs and on checks make no exception for what the ticket itself orders, so
#964, #985 and #992 would stop on their own text. A disagreement waits even when the reviewer has found a real
fault that the session could repair. And a small addition nobody asked for holds the whole PR. Exceptions to a
per-tool limit wait too, though Artem raised the limit in all four of these PRs that came to one (#812, #877, #884,
#896).

## Decision

**What is no hit.** What the ticket or its spec names, under rules 1 to 5; where the ticket leaves the choice to
Artem, the PR waits. One such choice does not wait: an exemption from a check (lint, format, coverage, the
architecture test) that the ticket itself asks for, also when the ticket says that Artem decides it. The session and
the reviewer decide it, and it stays a Deviation, closed by the delegation line. It reaches no further than the files
or the rule the ticket names, and the paragraph on RED lines in ADR-0068 still holds.

A field in the answer of an app-only tool, which only the Widget's view reads, is no change of a tool.

**The stop-list.** The PR waits for Artem when it:

1. adds a dependency;
2. contradicts, changes or replaces the decision of an accepted ADR. A new ADR that records a choice does not
   stop the PR, and stays `proposed` until Artem accepts it;
3. writes to or deletes from a Library in a way the ticket did not ask for;
4. loosens a test, a Baseline, a lint rule, a hook or CI in a way the ticket did not ask for;
5. changes an existing tool in a way the ticket did not ask for;
6. would spend more on evals than agreed: $5 of API for all delegated tickets together, on Haiku only. A session
   names the expected cost before a run, and one that would pass the sum waits before the run, not after it;
7. misses the gate of an eval its ticket asks for, or makes an older case worse, as that eval's README, ADR or the
   ticket defines both.

**Two limits are free.** The session raises `MAX_CATALOG_CHARS` to the next multiple of 5,000, as before. It also
raises a per-tool limit, of a description or an `outputSchema`, to the next multiple of 50 that fits, when the
reviewer agrees that the text or the field is needed. Each raise stays a Deviation, closed by the delegation line.

**A way out comes first.** With each stop the reviewer names the change to the PR after which it would agree, or
says that there is none. A change that is itself on the stop-list, or that leaves an acceptance criterion unmet, is
no way out.

- _They disagree._ The session may take the reviewer's option. Artem is asked when it keeps its own, or when there is
  no way out.
- _The PR hits the stop-list._ The session takes the addition out when the ticket's criteria hold without it, or
  repairs what caused the hit, for example an eval that got worse. Artem is asked only about what the ticket cannot
  do without.

After a rework a new reviewer reads the whole PR. There are at most two rounds of rework in a PR; what is stopped
after the second waits for Artem.

**Three PRs that wait.** While three delegated PRs wait for Artem at once, the coordinator starts no new ticket. Open
PRs with nothing stopped still merge. Work goes on by itself when fewer than three wait. This replaces the brake on
two PRs in a row.

**The brake** is for two cases: `main` is red, or Artem says stop. The coordinator then sets `delegation-stopped`, no
delegated ticket starts and no delegated PR merges, and it takes the label off only when Artem writes to go on. A
decision he undoes is no brake: it becomes a new ticket, and only what depends on it waits.

**Looking back.** The comment on the issue "Delegated decisions" (#1013) also names each option of the reviewer's that
the session took and each addition it left out, with what the PR had before. Artem can order either as a new ticket.

**Before the start**, the reviewer runs again on the same 28 PRs with these rules, on the subscription, and the
report also counts the PRs with a stop that has no way out. Artem reads the numbers and says whether to begin. #984
and #985 stay the trial.
The trial showed both paths: #984 merged without him, and #985 waited on the exemptions its ticket left to him, which
by _What is no hit_ would not wait now.

## Consequences

- Read from the first run's answers, about 5 of the 28 PRs would still wait. That is an estimate, not a run.
- Some additions Artem would have liked are left out. #1013 is where he sees them.
- The replay judges the reviewer, not the session. Whether a session reworks a PR well shows only in the trial.
- No CI run on `main` failed from 2026-12-11 to this decision, so that brake should be rare.

## Considered options

- **Keep the brake on two PRs in a row.** Rejected: a PR that waits means that the rules worked, and what depends on
  it waits anyway.
- **Ask Artem about every disagreement.** Rejected: the reviewer's point is often a fault to repair, not a choice.
- **Drop the stop-list for what is cheap to undo.** Rejected: a loosened check or a changed tool is easy to
  overlook, and leaving it out costs less than undoing it.

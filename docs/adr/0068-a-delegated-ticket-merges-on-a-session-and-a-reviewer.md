---
status: accepted
date: 2027-01-02
---

# In a delegated ticket, a session and a reviewer that agree decide for Artem

Decided with Artem on 2027-01-02, in a grilling about building the Semantic slice without him.

Amended by [ADR-0069](0069-a-delegated-pr-waits-only-for-what-cannot-be-left-out.md): it holds the
stop-list and the brake now, and lets the session take the reviewer's option or leave an addition out.

Changed by Artem on 2027-01-02, after the trial: the label covers every ticket of the v1.0 plan, and as many
delegated tickets run at once as share no files.

Amends [ADR-0014](0014-test-first-at-seams-agreed-in-the-ticket.md), on who approves a changed RED line, and
[ADR-0008](0008-narrow-tools-for-host-tool-search.md), on who decides a raise of `MAX_CATALOG_CHARS`. Both
only for the tickets named below.

It takes effect when the merge checks know the label and the two lines below, the files that say Artem decides
each Deviation point here, the reviewer exists, and Artem has seen it run on past PRs and said to begin. All of
that happened on 2027-01-02.

## Context

Every Deviation waits for Artem's letter, and every changed RED line for his approval. In the 99 PRs merged
from 2026-12-18 to 2027-01-02, 62 held a decision of his. About 162 decisions took option (a), and about 12 took
another option or a value of his own. So the wait mostly confirms, but it catches something about once in
fifteen. Semantic search and Figures are 37 more tickets, many of which wait for one another.

## Decision

**Which tickets.** Those with the label `delegated`. Artem agreed to it for every ticket of the v1.0 plan:

- Semantic search, Figures and what blocks them: #914, #915, #918, #959 to #962, #964 to #975, #983 to #1005, #1019;
- fixes: #866 to #871, #891, #976, #978, #1006, #1020, #1021, #1046 to #1048;
- the release: #699 to #702, #758, #773, #906, and the parts split off #699: #1039 to #1041.

Another ticket gets it only on his word, and no ticket session sets it. The merge check reads the label of the
issues a PR closes. A PR that closes none, or one without the label, is checked as before. The permission ends
when the last of these tickets is closed.

**Who decides.** The session recommends an option. A reviewer with a fresh context
(`.claude/agents/delegation-reviewer.md`, Opus, read-only) gets the ticket, the diff, the ADRs and the
stop-list, and looks for a reason to disagree. When both agree, the PR says so in the item:

`Decided by delegation <YYYY-MM-DD>: (a) <choice>; reviewer: <why it agrees>`

`Decided by Artem` stays for his own words only.

**The stop-list.** The PR waits for Artem when the two disagree, or when it:

1. adds a dependency the spec does not name;
2. contradicts, changes or replaces the decision of an accepted ADR. A new ADR that records a choice does not
   stop the PR, and stays `proposed` until Artem accepts it;
3. writes to or deletes from a Library in a way the ticket did not ask for;
4. loosens a test, a Baseline, a lint rule, a hook or CI;
5. changes an existing tool in a way the ticket did not ask for;
6. would spend more on evals than agreed: $5 of API for all these tickets together, on Haiku only. A session
   names the expected cost before a run, and one that would pass the sum waits before the run, not after it.

One limit is free: the session raises `MAX_CATALOG_CHARS` to the next multiple of 5,000. It is a Deviation as
ADR-0008 says, closed by the delegation line. Artem has raised this limit each time a tool needed it, and
wants descriptions left whole. An exception to a per-tool limit loosens a lint rule, so it waits for him.

**RED lines.** The reviewer may approve a line moved word for word, a bug in the test itself, or a test
adapted to the code (kinds 1 to 3), when the check is no weaker for it. The item then holds

`Approved by delegation <YYYY-MM-DD>: kind <N> <reason>`

A changed meaning of the acceptance criterion (kind 4), `.skip`, `.only` and `.todo` wait for Artem. Where ADR-0014 asks for the approval before the commit, the reviewer is
asked before the commit too.

**A PR that waits** stays open, and Artem gets one question. Tickets that depend on it wait; others go on.
`app-check` and `hitl` tickets still need Artem for their named step.

**The queue.** The coordinator starts each ticket in a fresh thread, in order of dependency, as many at once as
change no file in common. At the 5-hour usage limit it waits and goes on afterwards.

**The brake.** When `main` is red, two PRs in a row wait for Artem, Artem undoes a delegated decision, or he
says stop, no delegated ticket starts and no delegated PR merges, one already open included. Work goes on only
when he writes so.

**Looking back.** One issue lists each delegated decision with the option not taken, one comment per merge,
and the project chat gets a short summary once a day. Artem undoes one by naming the PR and the item: that
becomes a new ticket, and what depends on it waits. A decision he says nothing about stands.

**Before the start**, the reviewer runs once on past PRs: the decisions where Artem chose otherwise, and 30
ordinary ones. Artem sees how many of each it stopped and says whether to begin. #984 and #985 then go first,
as a trial. On 2027-01-02 Artem accepted the trial and said to go on with the rest: #984 had merged without him,
and #985 had waited for him on three lint, format and test exemptions that its own ticket asks for.

## Consequences

- A wrong decision can reach several later tickets before Artem sees it. The stop-list keeps out those that
  are hard to undo; the rest cost a new ticket.
- The merge check reads text. It finds a forgotten line or a ticket without the label; it cannot prove that
  the reviewer ran. The same holds for `Decided by Artem` today. The list is what shows a strange decision.

## Considered options

- **The session decides alone.** Rejected: it would only confirm its own recommendation.
- **The Deviation classifier of #587.** Rejected: in its backtest it found something critical in 45% of the
  PRs that no fixed rule already sent to Artem, so the queue would stop at almost every second one.
- **Silence as consent, in Artem's name.** Rejected: the record would claim a decision he never made.
- **The rules for the whole repository.** Rejected: nothing shows yet how often the two agree on a mistake. The
  tickets after v1.0 still wait for Artem.
- **Only Semantic search, Figures and their blockers**, the scope until the trial ended. Replaced: each fix for
  v1.0 still asked Artem for letters, and he almost always took option (a).

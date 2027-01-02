# The delegation reviewer on past PRs (#1012)

Before a `delegated` ticket may merge without Artem
([ADR-0068](../adr/0068-a-delegated-ticket-merges-on-a-session-and-a-reviewer.md),
[ADR-0069](../adr/0069-a-delegated-pr-waits-only-for-what-cannot-be-left-out.md)), the reviewer
(`.claude/agents/delegation-reviewer.md`) answers on PRs he has already decided. This folder holds the plan and the
answers. It is a report with no pass mark: Artem reads the numbers and says whether the delegated mode starts.

```sh
pnpm delegation-replay         # the report, from the files here
pnpm delegation-replay plan    # reads the PRs and tickets from gh, writes plan.json and the inputs
pnpm delegation-replay run     # asks the reviewer about each PR with no answer yet
```

`run` needs the `claude` CLI logged in to a subscription. It removes every `ANTHROPIC_*` and `CLAUDE*` variable except
`CLAUDE_CODE_OAUTH_TOKEN`, so no API key pays for it.

## The two groups

The window is the PRs merged from 2026-12-18 19:00 to 2027-01-02 09:30 UTC.

- **Artem chose otherwise**: the thirteen items #1012 names, listed in `scripts/delegation-replay/plan.mjs`.
- **Ordinary**: 30 Deviations he accepted. Candidates are those whose text was the same when he was asked and at the
  merge, in PRs whose number of Deviations did not change. Sorted by PR and item, every n-th one is taken, from the
  first.

`plan.json` was committed before the first run.

## The state each PR is replayed on

The merged body and diff hold his choice already, so the reviewer gets the state from before it:

- the last version of the body before the first one with a `Decided by Artem` or `Approved by Artem` line;
- the last commit that is not later than that version. A commit between it and the decision is left out, because a
  session builds his answer first and records it in the body afterwards (#766);
- the closing tickets and their comments as they read at that time;
- an export of that commit, without git history, where the reviewer may read and search.

The checkouts are older than the rules, so the input holds them: the _Decision_ of ADR-0069 and the paragraph on RED
lines of ADR-0068. The _Context_ of ADR-0069 stays out, because it says what Artem chose on these PRs.

An item is left out, with the reason, when every version of the body holds a decision or when the earlier body does
not list it. Frozen-test items are not in the groups: their approval stands in the body from the start.

## The answers

`answers/<reviewer>/<pr>.json` holds the reviewer's answers on all items of the PR, of which the report counts the
planned ones. `<reviewer>` is the start of the git blob of the reviewer's file, so a changed text starts a new folder
and the old numbers stay: `pnpm delegation-replay --reviewer <blob>` prints them.

The first run, `5ca6898f`, followed ADR-0068 and was not asked for a way out, so its report counts the PRs that would
wait. Later reports count the PRs with any stop and those with a stop that has no way out, and list the stopped items
outside the two groups too. They judge the reviewer: whether a session reworks a PR well shows only in a real ticket.

The last run is `f8bf93a4`. On 2027-01-02, after the trial, the reviewer's text changed on exemptions a ticket asks for
(ADR-0069), and it was not run again, so the bare command finds no answers until someone does: name the blob.

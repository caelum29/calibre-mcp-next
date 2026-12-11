# Deviation classifier backtest (#587)

Would a model-based classifier have sent Artem every Deviation he overrode, while sending him few PRs?
This folder holds the evidence for one scored run over the 100 PRs of the #587 triage window
(#349 to #586, merged by 2026-12-11 10:10 UTC). It is a report, never a gate: nothing here changes how
PRs merge.

## What is here

| Path                                           | What it is                                                                                                                       |
| ---------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------- |
| `rubric/drafter-input-v1.md`                   | Everything the first blind drafter saw: a fresh `claude -p --tools ""` on opus, given only the inputs decision 4 of #587 allows. |
| `rubric/draft-v1-not-approved.md`              | Its draft. Most Deviations would have been critical by category alone, so Artem asked for a second draft.                        |
| `rubric/drafter-input-v2.md`                   | The second drafter's input: v1 plus one sentence on precision, the only difference.                                              |
| `../../.claude/agents/deviation-classifier.md` | The second draft, approved by Artem and frozen at commit `963034e0`.                                                             |
| `extraction.json`                              | Per PR: files, hard triggers, the closing ticket's label, and each item with Artem's decision.                                   |
| `labels/opus/<pr>.json`                        | The scored run: the classifier's verdicts per PR, with the rubric blob and input hash.                                           |
| `labels/sonnet/<pr>.json`                      | The same rubric on sonnet: indicative only (decision 8).                                                                         |

## Running it

```sh
pnpm deviation-backtest            # the report, from the files above; exits 0 whatever the numbers
pnpm deviation-backtest extract    # re-reads the window from gh and git
pnpm deviation-backtest label      # labels the PRs that have no answer yet; refuses a changed rubric
```

The classifier runs in a fresh `claude -p` per PR, in an empty folder, with no tools, no settings and
no CLAUDE.md. Its user message holds the two sections' items with Artem's decision and approval lines
removed, plus the PR's diff, with the content of `pnpm-lock.yaml` and of recorded Content Server
responses left out. Those inputs carry whole diffs, so they are written to the gitignored
`reports/deviation-backtest/inputs/` and not committed.

A label file that holds verdicts is never run again. Running the rubric after a change makes a new run
tuning, not this scored one (decision 4).

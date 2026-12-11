---
status: proposed
date: 2026-12-10
---

# A merge gate lets GitHub auto-merge PRs on soft paths and parks the rest

Proposed from the session of 2026-12-10 that Artem asked for ("agents merge simple, agreed PRs; ask me
only when there are many Deviations or serious ones"). It stays `proposed` until Artem accepts it.

## Context

Artem typed `мерж` on 256 of 256 merged PRs and 0 of them was reverted. In the 71 PRs of the last 120 that
had Deviations, he picked the option "as built" for about 98% of the Deviations on soft paths (`src/domain`,
`src/app`, `src/adapters`, `test`) and about 92% on hard ones (the tool catalog, ADRs, CI, dependencies). The
merge step and the Deviation walk-through cost him a round per PR for a decision he almost always confirms.
Auto-merge was refused on purpose in #409 (a merge later, with no hook looking), and the repo had it off.

## Decision

- **A merge gate decides, a workflow carries it out.** `.github/workflows/merge-gate.yml` runs on
  `pull_request_target`: it reads the PR through the API only and runs `scripts/merge-gate.mjs` from `main`,
  never the PR's code. A PR it lets through gets `gh pr merge --auto --squash`: GitHub merges it when the
  required checks pass, so CI and `merge-ready` stay the check. Any other PR gets the `gate:park` label and
  Artem merges it as before. One sticky comment per PR says which, and why.
- **The gate lets a PR through when all of these hold** (`scripts/lib/merge-policy.mjs`, `scripts/lib/merge-gate.mjs`):
  - it changes no **hard path**: `.github/`, `.githooks/`, `.claude/`, `scripts/`, `patches/`, `src/tools/`,
    `src/domain/kernel/error-codes.ts`, `eval/`, `docs/adr/`, `docs/agents/`, every `AGENTS.md`/`CLAUDE.md`,
    `GLOSSARY.md`, `CODING_STANDARDS.md`, `.out-of-scope/` and every file at the repo root but `README.md`
    (dependencies, toolchain, settings). A rename counts by both names. These cover the blockers of the
    overnight orchestrator (public tool surface, new dependency or env var, ranking and eval code, a changed
    decision); a re-index or migration path has no folder yet;
  - it has at most **3 Deviations without Artem's decision**, and no `## Frozen-test exception`;
  - it is no draft, targets `main`, comes from this repo, and its author is `caelum29`: the repo is public,
    so a stranger's PR never auto-merges.
- **Seriousness comes from the diff, never from the PR's words.** A PR cannot move itself into the soft zone
  by wording its Deviations; it can only change files.
- **The policy decides the Deviations "as built".** `merge-ready` and guard-git read the same
  `mergePolicy`: a PR it lets through needs no `Decided by Artem` line, and their log line says how many
  Deviations the policy decided. Artem can overturn one after the merge; the comment lists them. A hard PR,
  or one with more than 3 undecided Deviations, keeps the rule of AGENTS.md: Artem decides each.
- **Agents still never run `--auto`.** guard-git's refusal (#409) and the `run-ticket` rule stay; only the
  workflow turns auto-merge on, from a file an agent cannot change without a hard-path PR that Artem merges.
- **Off switch:** turn "Allow auto-merge" off in the repo settings. The gate then still labels and comments
  and merges nothing.

## Consequences

- **A merge made with `GITHUB_TOKEN` starts no `push` run**, so `ci.yml` has `workflow_dispatch` and the
  gate dispatches it on `main` after an auto-merged PR. Closing keywords (`Closes #N`) of a PR merged this way
  need a check on the first live merge: if the issue stays open, a GitHub App identity for the gate is the fix.
- **A doubt parks.** A PR whose file list the API may have cut short (3000 files, or fewer listed than the
  API counts), whose JSON does not parse or whose API call fails is parked, and auto-merge is turned off
  first: a parked PR never keeps an earlier auto-merge. A `gh` call of the gate that fails turns its run red.
- **The checks that gate the merge are the ruleset's.** `merge-ready`, `frozen-red-tests`, `static`,
  `conventional-title` and `test (24)` are required on `main` (read from the ruleset on 2026-12-10);
  auto-merge waits for all of them. If one leaves the list, the gate no longer protects what it did.
- **A window remains.** A push that adds a hard path leaves a writer's auto-merge on until the gate's run for
  that push turns it off, about a minute. `merge-ready` still blocks the merge unless Artem decided every
  Deviation. Closing the window needs the gate itself as a required check, a ruleset change for Artem.
- **The gate is gatekeeping, not a wall.** Agents run with Artem's own `gh` login, so an agent could forge a
  `Decided by Artem` line, as it could before. A wall needs the agents to run with a token of their own and
  the gate with a GitHub App's; settle that before the soft zone grows.
- **The thresholds are guesses from 120 PRs**: 3 Deviations, the hard-path list. A soft PR whose Deviation
  Artem overturns is the signal to tighten them; count them with `gh pr list --label gate:auto-merge`.
- **Not in this ADR:** a plan allowlist from the ticket's file list (no ticket has a `## Files` section yet),
  Dependabot bumps (their files are hard paths, so they park), and write/Confirmation code in `src/domain/write/`,
  which stays soft.

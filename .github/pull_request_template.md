## Summary

<!-- What changes and why, in GLOSSARY.md terms. Link the issue: Closes #N; a partial PR writes `Refs #N`. -->

## Decisions

<!-- ADRs added or touched, or "none". A change that contradicts an ADR says so here; one the ticket did not ask for is also listed under Deviations. -->

## Deviations

<!-- `none`, or one bullet per Deviation. A **Deviation** is what the ticket did not ask for and Artem can see in behaviour. Always one, visible or not, when the ticket did not ask for it: a changed existing test assertion (one already on `main`); an added, changed or contradicted ADR; a limit or cap set or moved; a hook or CI file touched; a client-facing value, outcome, error code or message text added or changed. A field in the answer of an app-only tool (`_meta.ui.visibility: ["app"]`), which only the Widget's view reads, is not client-facing and goes under `## Decisions`; what the view then shows or tells the model stays a Deviation. What Artem cannot see and is not on this list goes under `## Decisions`. A kept 'not asked for' finding of the Spec review is judged by the same rule. Examples are in AGENTS.md, Decisions. Artem decides each Deviation before merge: write his decision on a line of its own inside the bullet, as `Decided by Artem <YYYY-MM-DD>: …`; guard-git refuses `gh pr merge` without it. In a ticket labelled `delegated`, ADR-0068 says who decides, and the form of that line. -->

## Test plan

<!-- Commands run, each with pass or fail. No test counts: CI's run holds them, and a typed count goes stale with the next commit. `pnpm check` runs everything CI runs. Add a `- Code review: <sha>` line with the commit the code-review skill last covered; guard-git refuses `gh pr merge` without it, or when the branch changed any file but `*.md` after that commit; the merge-ready CI job checks the same. List each `pnpm mutate` survivor on the changed lines as "killed by <test>" or "equivalent: <reason>". -->

## Old code

<!-- Required when the PR closes an issue with a `### Old code` section, else `none`: one bullet per path that section names in backticks (a path after "Not" too), written as in the issue, then `:` and one verdict: `ported as is`, `ported with changes: <reason>`, `rewritten: <reason>` or `not ported: <reason or #N>`. Example: - `src/ui/board-cache.ts`: not ported: the ticket excludes it. The PR title check fails it otherwise. -->

## Left undone

<!-- `none`, or one bullet per acceptance criterion or reviewer finding not done, each naming its follow-up issue (#N). Required when a body written with `## ` sections closes an issue; the PR title check fails it otherwise. -->

---
status: accepted
date: 2026-11-29
---

# Mutation runs are fresh, on the lines a branch changes

Amends [ADR-0018](0018-quality-gates-beyond-coverage.md), which says that `pnpm mutate`, and later
the CI gate, run Stryker in incremental mode. Decided with Artem in retro 7
([#168](https://github.com/caelum29/calibre-mcp-next/issues/168), shipped in
[#201](https://github.com/caelum29/calibre-mcp-next/pull/201)) and recorded after retro 9
([#203](https://github.com/caelum29/calibre-mcp-next/issues/203)). ADR-0018's policy is unchanged:
mutation testing reports during the Read Slice, and a CI gate of about 90% on changed lines follows
it.

## `pnpm mutate` runs fresh

- **No incremental reuse.** `stryker.config.json` sets `"incremental": false`, so every run mutates
  and tests from scratch and needs no `--force`.
- **Changed lines, not changed files** (since [#143](https://github.com/caelum29/calibre-mcp-next/pull/143)).
  With no `--mutate`, it mutates the `src/` `.ts` lines that differ from the merge-base with
  `origin/main`: committed, uncommitted and untracked. A moved file counts only its edited lines.
  `--mutate <files>` mutates the named files, whole or as `file:start-end` ranges, instead.
- **It ends with the survivors on those lines**, on both paths: Survived, NoCoverage and Timeout
  mutants.
- **A Timeout is re-checked.** Stryker counts a Timeout as killed, yet a hung test proves nothing:
  in [#130](https://github.com/caelum29/calibre-mcp-next/issues/130), 9 of 13 such mutants survived
  a 60 s timeout. Each line with a Timeout mutant is run again with a 60 s per-mutant timeout, and
  the final list shows that second run's status.
- **Report only.** The exit code never depends on the score; it is non-zero only when Stryker itself
  fails, as on a broken dry run. Reading the survivors before a PR stays the implementer's job, as
  ADR-0018 says.

Why fresh: the incremental file, `reports/stryker-incremental.json`, lived in the worktree folder
and went stale between runs. A worktree is switched from branch to branch, so every branch it hosted
fed the same file, and other branches' mutants came back as survivors. In
[#168](https://github.com/caelum29/calibre-mcp-next/issues/168) (problem 2) at least 7 of 8 ticket
sessions passed `--force` on every run, and in retro 8 one table listed 115 survivors and 20
Timeouts from files of older branches. A fresh run on changed lines is small enough that reuse
saves little.

## The CI gate after the Read Slice

The gate may use Stryker's incremental mode only with an `incrementalFile` of its own, per branch or
per CI cache key, never one file shared across branches or worktrees. Otherwise it runs fresh. The
ticket that adds the gate chooses, and sets the exact threshold of about 90% on changed lines, as
ADR-0018 says.

## Considered

- **Keep incremental mode locally, with an `incrementalFile` per worktree.** Rejected: a worktree
  hosts one branch after another, so a per-worktree file goes stale the same way. A file per branch
  would work, but it adds cleanup for a run that is already small, and stale results are the failure
  this ADR exists to stop.
- **Edit ADR-0018 in place.** Rejected: an accepted decision does not change
  ([docs/adr/README.md](README.md)). ADR-0018 keeps its text and gets an `Amended by` line.

# Metrics: escaped defects and Deviations

For Artem. `pnpm metrics` reads the repository's own history and prints a report. It gates nothing: it
is not in `pnpm check` or CI, and exits 0 whatever the numbers. Do not put it in agent instructions: an
agent that knows about an escaped-defect count can lower it by labelling a fix `refactor:`.

```bash
git fetch origin
```

```bash
pnpm metrics
```

| Option           | Meaning                                                                              |
| ---------------- | ------------------------------------------------------------------------------------ |
| `--since <date>` | report the commits from this date (`2026-12-01`) on; an origin may be older          |
| `--ref <ref>`    | the history to read, default `origin/main`                                           |
| `--json`         | the same data as JSON; use `pnpm -s metrics --json` so pnpm prints no banner into it |

It needs a full clone (in a shallow one it refuses: `git fetch --unshallow`) and a logged-in `gh`,
for the PR bodies.

## How an origin is found (SZZ)

For each `fix:` commit on the first-parent history, `git blame` on its parent names the commits that
wrote the `src/` lines the fix deleted or changed; `*.md` and `*.module.ts` are left out. The commit
with the most of those lines is the origin (the newest on a tie). `14/20` in **lines blamed** means
the origin wrote 14 of the 20 lines.

- **Fix of a fix:** the origin is itself a `fix:`. It counts against no feature; in the hotspots it
  counts for the origin of the first fix, or for the first fix itself when that one has no origin.
- **Hotspot:** an origin with two or more fixes, fixes of a fix included.
- **Deviations:** the top-level bullets under `## Deviations` of each merged PR. A body without the
  section is counted as "no section", not as 0.

## Limits

- Blame names the last commit that touched a line, so a refactor that moved code takes the blame for it.
- A fix that only adds lines has no origin.

A row says where to look, for example which commits' sessions to give `/retro`; it is not a verdict
on the commit.

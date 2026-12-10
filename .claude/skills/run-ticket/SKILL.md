---
name: run-ticket
description: Run one calibre-mcp-next ticket on the Mac from fresh origin/main to merge: test first, review, Deviations for Artem, PR, merge on his typed мерж. Use when a brief or Artem says implement #N or run-ticket #N.
---

# run-ticket

Ours, edited in place. It carries the whole ticket flow, so a brief says "use the run-ticket skill on #N" plus the ticket's specifics.

It is model-invoked because `implement` is user-only and the Skill tool refuses a relayed `/implement` (#531: 41 minutes lost).

Base, from `implement` in `mattpocock/skills`:

- Implement the work described by the user in the spec or tickets.
- If the user passes a ticket reference, fetch it from the issue tracker and state its title before starting. If the reference is ambiguous, ask.
- Call the Skill tool with "tdd" where possible, at pre-agreed seams.
- Run typechecking regularly, single test files regularly, and the full test suite once at the end.
- Once done, call the Skill tool with "code-review" to review the work.
- Commit your work to the current branch.

## Flow

1. **Setup.** Work only in this session's own worktree (the main checkout is Claude Desktop's build).
   - `git fetch`, then `git switch --detach origin/main`, then `pnpm worktree:setup`.

   Done when `git status` is clean on a fresh `origin/main`.
2. **Implement test first.** Read the ticket, its `Seams under test`, `GLOSSARY.md` and the ADRs for the area.
   - Commit the failing test first as `test(<scope>): failing test for #<n>` (ADR-0014).
   - When the diff touches `src/tools/`, load the `nestjs-mcp` skill first.

   Done when the test is red for the reason the ticket names. A ticket with no test seam (tooling, docs) follows its own "Done when" list.
3. **Review and verify.**
   - Run `code-review`.
   - When `src/` or `scripts/lib/` lines changed, run `pnpm mutate` (foreground, Bash `timeout: 600000`, as AGENTS.md "Commands" says).
   - Run the full suite once.

   Done when the PR body can carry `Code review: <sha>` for the last commit that changed a non-Markdown file.
4. **Open the PR.** Artem asked on 2026-12-10 for no question before it: the merge gate (ADR-0048) is what stands between a PR and `main`. Write the body with the `pr` skill. When the brief gives the attribution lines (a session the coordinator started), put them and `Model: <model> <effort>` in it: `scripts/lib/pr-body-check.mjs` rejects a `Model:` line without the `claude-projects-attribution` comment (#532, 2026-12-09). A session Artem started by hand writes neither.

   Done when `node scripts/pr-body-check.mjs <file>` passes. Then `gh pr create --body-file <file>`.
5. **Deviation walk-through.** First read what the merge gate (ADR-0048) did: the `gate:` label and the sticky comment on the PR, a minute after it opens (`gh pr view <N> --json labels,comments`). With `gate:auto-merge` there is nothing to walk through and no `мерж` to wait for: GitHub merges the PR once the required checks pass, so watch it merge (`gh pr checks <N> --watch --required`, then `gh pr view <N> --json state`) and report the merge commit. With `gate:park` (a hard path, or more than 3 undecided Deviations) do the walk-through below. Collect every bullet of `## Deviations` plus each "not asked for" finding of the Spec review that you kept (retro 15 finding 3, 2026-11-30: the format lived in briefs, and a brief that forgot a line got `?` back). Present them in one message, one numbered list, in Ukrainian (code, identifiers and the PR body stay English). Per item:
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
6. **After Artem types `мерж`:** the approval is his own message in this thread; quote it.
   - Check the body has `Code review: <sha>`. When a non-Markdown file changed after that commit, run `code-review` again first.
   - Wait in the foreground: `gh pr checks <N> --watch --required` with Bash `timeout: 600000`. When the call times out, run it again.
     - Why foreground: the call holds the turn open until it exits, and CI takes 2 to 3 minutes (2026-12-09 runs).
     - A background watch ended the turn without waiting (retro 21 #183).
   - When a required check fails, fix it on the branch, run `code-review` again, and tell Artem before the next merge attempt.
   - Merge once the required checks pass: `gh pr merge <N> --squash`, never `--auto` (#409, 2026-12-07: GitHub would merge later with no hook looking).

   Done when you have reported the merge commit in one reply, and, when `.claude/hooks/` changed, that it takes effect after Artem pulls the main checkout and runs `pnpm desktop`.

## Pruning

Drop a step when the briefs carry the flow again, or when a relayed command arrives as a real slash command (the hook ticket filed with #555).

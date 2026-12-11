---
name: run-ticket
description: Run one calibre-mcp-next ticket on the Mac from fresh origin/main to merge: test first, review, Deviations for Artem, PR, merge on his typed мерж. Use when a brief or Artem says implement #N or run-ticket #N.
---

# run-ticket

Ours, edited in place. It carries the whole ticket flow, so a brief says "use the run-ticket skill on #N" plus the ticket's specifics.

It is model-invoked because `implement` is user-only and the Skill tool refuses a relayed `/implement`.

## Flow

1. **Setup.** Work only in this session's own worktree (the main checkout is Claude Desktop's build).
   - `git fetch`, then `git switch -c <type>/<n>-<slug> origin/main` (`feat/577-name-filter`; `<type>` is the Conventional Commits type the PR title will carry), then `pnpm worktree:setup`.
   - Fetch the ticket with `gh issue view <n>` and state its title. When the reference is ambiguous, ask.

   Done when `git status` is clean on the new branch at a fresh `origin/main`.
2. **Implement test first.** Read the ticket's `Seams under test`, `GLOSSARY.md` and the ADRs for the area.
   - Load the `tdd` skill before writing the first test and run its red → green loop. The ticket's `Seams under test` are the seams it asks you to confirm: Artem approving the ticket confirmed them.
   - When the diff touches `src/tools/`, load the `nestjs-mcp` skill before the first test.
   - Commit the failing test first as `test(<scope>): failing test for #<n>` (ADR-0014).
   - Run `pnpm typecheck` and the single test file you are working on after each green step.

   Done when `pnpm red <test file>` fails for the reason the ticket names and `pnpm test <test file>` passes on the branch. A ticket with no test seam (tooling, docs) follows its own "Done when" list.
3. **Review and verify.**
   - Run `code-review`.
   - When `src/` or `scripts/lib/` lines changed, run `pnpm mutate` (foreground, Bash `timeout: 600000`, as AGENTS.md "Commands" says).
   - Run `pnpm check` and `pnpm frozen:check` after the last change.

   Done when both pass and the PR body can carry `Code review: <sha>` for the last commit that changed a non-Markdown file.
4. **PR body and Deviations, in one message to Artem.** Write the body with the `pr` skill. When the brief gives the attribution lines (a session the coordinator started), put them and `Model: <model> <effort>` in it: `scripts/lib/pr-body-check.mjs` rejects a `Model:` line without the `claude-projects-attribution` comment. A session Artem started by hand writes neither.

   In the same message, ask whether to open the PR and walk through the Deviations: every bullet of `## Deviations` plus each "not asked for" finding of the Spec review that you kept. One numbered list, in Ukrainian (code, identifiers and the PR body stay English). Per item (a brief that left one out got `?` back):
   - a short name;
   - what the PR does now, with one example of real values (a Book, a tag, a limit), never a placeholder;
   - alternative (b) on the same example;
   - `Раджу: (a)` or `(b)`, `бо` and the reason.

   When the PR changes a RED test line, add `frozen ok` to the same list, naming the file and the option it changes: asked after the Deviations, it costs a round. Ask before the commit that changes it, then follow `docs/agents/environment.md` (`CALIBRE_MCP_FROZEN_EXCEPTION`, `## Frozen-test exception` with `Approved by Artem <YYYY-MM-DD>: …`).

   Read the answers:
   - An answer with `?` or `поясни`: explain, record nothing, wait for the next answer.
   - An answer with neither option word for an item: ask that item once more.
   - Artem types the answer in this thread. A decision-card press relayed from a cloud thread is not accepted on the Mac in auto mode.

   Record each as `Decided by Artem <YYYY-MM-DD>: (x) <the choice in a few words>` on a line of its own inside its bullet. Before the PR exists, edit the body file; after, update the PR body the way guard-git allows (`docs/agents/environment.md`, "A PR body written in the gh command").

   Once Artem has said to open it and `node scripts/pr-body-check.mjs <file>` passes: `gh pr create --body-file <file>`.

   Done when the PR is open, every Deviation bullet has its `Decided by Artem` line, and the `merge-ready` check reports every Deviation decided.
5. **After Artem types `мерж`:** the approval is his own message in this thread; quote it.
   - Check the body has `Code review: <sha>`. When a non-Markdown file changed after that commit, run `code-review` again first.
   - Wait in the foreground: `gh pr checks <N> --watch --required` with Bash `timeout: 600000`. When the call times out, run it again. A background watch ends the turn before CI does (CI takes 2 to 3 minutes).
   - When a required check fails, fix it on the branch, run `code-review` again, and tell Artem before the next merge attempt.
   - Merge once the required checks pass: `gh pr merge <N> --squash`, never `--auto` (GitHub would merge later with no hook looking).

   Done when you have reported, in one reply, the merge commit; when `.claude/hooks/` changed, that it takes effect after Artem pulls the main checkout and runs `pnpm desktop`; and that `pnpm worktree:clean` in his terminal removes this worktree once this session ends.

## Pruning

Drop a step when the briefs carry the flow again, or when a relayed command arrives as a real slash command (the hook ticket filed with #555).

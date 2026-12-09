---
name: run-ticket
description: Run one calibre-mcp-next ticket on the Mac from fresh origin/main to merge: test first, review, Deviations for Artem, PR, merge on his typed мерж. Use when a brief or Artem says implement #N or run-ticket #N.
metadata:
  credits:
    skill: implement
    organisation: mattpocock/skills
    url: "https://github.com/mattpocock/skills/blob/main/skills/engineering/implement/SKILL.md"
---

# run-ticket

Our own skill (edited in place, not vendored). It carries the whole ticket flow, so a brief says "use the run-ticket skill on #N" plus the ticket's specifics. `implement` is user-only, and the Skill tool refuses a relayed `/implement` (#531: 41 minutes lost); this one is model-invoked.

The base, from `implement` (`mattpocock/skills`):

- Fetch the ticket from the issue tracker and state its title before starting. If the reference is ambiguous, ask.
- Call the Skill tool with "tdd" at the pre-agreed seams.
- Run typecheck and single test files regularly, the full suite once at the end.
- Call the Skill tool with "code-review" once done.
- Commit your work to the current branch.

## Flow

1. **Setup.** In this session's own worktree run:
   - `git fetch`, then `git switch --detach origin/main`, then `pnpm worktree:setup`.
   - Leave the main checkout untouched: it is Claude Desktop's build.

   Done when `git status` is clean on a fresh `origin/main`.
2. **Read the ticket** and its `Seams under test`; read `GLOSSARY.md` and the ADRs for the area.
   - Commit the failing test first as `test(<scope>): failing test for #<n>` (ADR-0014).
   - Run typecheck and single test files while working.

   Done when the test is red for the reason the ticket names. A ticket with no test seam (tooling, docs) follows its own "Done when" list.
3. **Review and verify.**
   - Run `code-review`.
   - When `src/` or `scripts/lib/` lines changed, run `pnpm mutate` in the foreground with Bash `timeout: 600000`.
   - Run the full suite once.

   Done when the PR body can carry `Code review: <sha>` for the last commit that changed a non-Markdown file.
4. **Ask Artem before opening the PR.** Write the body with the `pr` skill and the repo's PR template.
   - A coordinated session adds `Model: <model> <effort>` and the attribution lines its instructions give.
   - `scripts/lib/pr-body-check.mjs` rejects a `Model:` line without the `claude-projects-attribution` comment (#532).

   Done when `node scripts/pr-body-check.mjs <file>` passes.
5. **Deviation walk-through.** Collect every bullet of `## Deviations` plus each "not asked for" finding of the Spec review that you kept (retro 15 finding 3, 2026-11-30: the format lived in briefs, and a brief that forgot a line got `?` back). Present them in one message, one numbered list, in Ukrainian (code, identifiers and the PR body stay English). Per item:
   - a short name;
   - what the PR does now, with one example of real values (a Book, a tag, a limit), never a placeholder;
   - alternative (b) on the same example;
   - `Раджу: (a)` or `(b)`, `бо` and the reason.

   When the PR changes a RED test line, add `frozen ok` as an item of its own, naming the file and the option it changes (retro 20 finding 3, retro 22 finding 4: asked after the Deviations it cost a round).

   Read the answers:
   - An answer with `?` or `поясни`: explain, record nothing, wait for the next answer.
   - An answer with neither option word for an item: ask that item once more.
   - Artem types the answer in this thread. A decision-card press relayed from a cloud thread is not accepted on the Mac in auto mode (PR #250, 2026-11-30).

   Record each as `Decided by Artem <YYYY-MM-DD>: (x) <the choice in a few words>` on a line of its own inside its bullet, then update the PR body the way guard-git allows (`docs/agents/environment.md`, "A PR body written in the gh command"). Done when the `merge-ready` check reports every Deviation decided.
6. **After Artem types `мерж`:** the approval is his own message in this thread; quote it.
   - Check the body has `Code review: <sha>`. When a non-Markdown file changed after that commit, run `code-review` again first.
   - Wait in the foreground: `gh pr checks <N> --watch --required` with Bash `timeout: 600000`. A foreground call holds the turn open until it exits, and CI takes 2 to 3 minutes (2026-12-09 runs); a background watch ended the turn without waiting (retro 21 #183). When the call times out, run it again.
   - Merge once the required checks pass: `gh pr merge <N> --squash`. Skip `--auto` (#409: GitHub would merge later with no hook looking).
   - Report in one reply: the merge commit, and, when `.claude/hooks/` changed, that it takes effect after Artem pulls the main checkout and runs `pnpm desktop`.
7. **When the diff touches `src/tools/`,** load the `nestjs-mcp` skill before implementing and again before review.
   Done when its "Adding a tool" steps and the tool test checks hold for the diff.

## Pruning

Drop a step when the briefs carry the flow again, or when a relayed command arrives as a real slash command (the hook ticket filed with #555). Each reason above carries its retro or PR, so the test is "does it still hold?".

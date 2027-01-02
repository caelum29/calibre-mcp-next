---
name: run-ticket
description: Run one calibre-mcp-next ticket on the Mac from fresh origin/main to merge: test first, review, PR, Deviations for Artem, merge once they are decided and CI is green. Use when a brief or Artem says implement #N or run-ticket #N.
---

# run-ticket

Ours, edited in place. It carries the whole ticket flow, so a brief says "use the run-ticket skill on #N" plus the ticket's specifics.

It is model-invoked because `implement` is user-only and the Skill tool refuses a relayed `/implement`.

## Flow

After any question to Artem, end the turn and do nothing else until his reply arrives: his typed answer queues until the turn ends.

1. **Setup.** Work only in this session's own worktree (the main checkout is Claude Desktop's build).
   - `git fetch`, then `git switch -c <type>/<n>-<slug> origin/main` (`feat/577-name-filter`; `<type>` is the Conventional Commits type the PR title will carry), then `pnpm worktree:setup`.
   - Fetch the ticket with `gh issue view <n>` and state its title. When the reference is ambiguous, ask.
   - **Claim it** before you read further. Look for another session's work first: `gh issue view <n> --json assignees` and `gh pr list --json number,title,body --jq '.[] | select(.body | test("(Closes|Refs) #<n>\\b")) | {number, title}'`. An assignee, or an open PR that does this ticket, means it is taken: tell Artem which and end the turn, unless this thread set it or the brief says the ticket is claimed for you. Otherwise run `gh issue edit <n> --add-assignee @me`; every session reads the assignee as "in progress" (#27 was done twice on 2026-12-27, because the first session had not claimed it). When you stop without a PR, take the claim back with `--remove-assignee @me`.
   - **Label `delegated`** (`gh issue view <n> --json labels`): read [`DELEGATED.md`](DELEGATED.md) before step 2. It replaces the parts of steps 2, 4 and 5 that wait for Artem. Without the label it does not apply.

   Done when the ticket is assigned and `git status` is clean on the new branch at a fresh `origin/main`.
2. **Implement test first.** Read the ticket's `Seams under test`, `GLOSSARY.md` and the ADRs for the area.
   - Load the `tdd` skill before writing the first test and run its red → green loop. The ticket's `Seams under test` are the seams it asks you to confirm: Artem approving the ticket confirmed them.
   - When the diff touches `src/tools/`, load the `nestjs-mcp` skill before the first test.
   - Before the first edit in a `src/<layer>/` folder or `test/`, read that folder's `AGENTS.md` with the Read tool: it loads by itself only through file tools, so a session editing through Bash never saw it (9 of 44 cases, retro 27).
   - Commit the failing test first as `test(<scope>): failing test for #<n>` (ADR-0014).
   - A change to a RED test line needs Artem's approval and their kind of change (ADR-0014). `pnpm frozen:verdict` says when you ask for them. Commit your other work, make the RED line edit on its own, `git add` it and run the command:
     - **may wait** (exit 0): commit it with `CALIBRE_MCP_FROZEN_EXCEPTION` (`docs/agents/environment.md`), keep its `## Frozen-test exception` item for the PR body, with `Pending Artem: <why>` in place of the approval, and go on. Step 4 asks.
     - **stop** (exit 1, or 2 when git failed): take the edit back (`git restore --staged --worktree <file>`), ask now and end the turn. A tree left uncommitted makes the Stop hook run `pnpm check`. After the answer, make the edit and commit it.
   - **The frozen question**, here and in step 4, names the file and the line's old and new text. It spells out the four kinds from `docs/agents/environment.md`, says next to them in one sentence which kind you think fits and why, and ends with the reply line `frozen ok <1-4>`, the number left for Artem. The recorded kind is the number Artem typed, also when it differs from yours: record it without arguing, and ask again when the answer has none. Your suggestion stays in the chat, out of the PR body (`## Frozen-test exception` and its `Pending Artem:` line included), because the Deviation classifier reads the body and labels the kind on its own. The approval is `Approved by Artem <YYYY-MM-DD>: kind <N> <reason>`.
   - Run `pnpm typecheck` and the single test file you are working on after each green step.

   Done when `pnpm red <test file>` fails for the reason the ticket names and `pnpm test <test file>` passes on the branch. A ticket with no test seam (tooling, docs) follows its own "Done when" list.
3. **Review and verify.**
   - Run `code-review`.
   - When `src/` or `scripts/lib/` lines changed, run `pnpm mutate` (foreground, Bash `timeout: 600000`, as AGENTS.md "Commands" says).
   - When the diff changes the Reader view, run `pnpm -s reader:draw` and read its screenshot before you ask for the Code tab check, which it does not replace (`docs/test-library.md`, "Draw the Reader").
   - Run `pnpm check` (Bash `timeout: 600000`) and `pnpm frozen:check` after the last change.
   - With a pending item, `pnpm frozen:check` stays red until Artem approves. That failure is expected when the lines it lists are ones you committed as may wait (or Artem already approved); say so in step 4's message. Fix anything else it reports.
   - When `pnpm check` runs longer than 10 minutes (the foreground `timeout: 600000` ends first), commit (asking ends the turn, and the Stop hook would rerun the check on uncommitted changes), report the elapsed time and the Mac load (`uptime`) to Artem and ask whether to keep waiting: a session that waited silently cost an evening. On yes, run it with `run_in_background: true`.
   - Send a re-review after fixes (here or in step 5) to the same two `code-review` agents with `SendMessage`, which keeps their context (this replaces the fresh start `code-review` asks for); when the tool cannot reach them, launch new ones. Tell Artem which it was.

   Done when both pass (a pending approval apart) and the PR body can carry `Code review: <sha>` for the last commit that changed a non-Markdown file.
4. **Open the PR, then send Artem the Deviations and the pending items.** Write the body with the `pr` skill. When the brief gives the attribution lines (a session the coordinator started), put them in it. A session Artem started by hand writes none.

   A **Deviation** is what the ticket did not ask for and Artem can see in behaviour. Always one, visible or not, when the ticket did not ask for it: a changed existing test assertion (one already on `main`); an added, changed or contradicted ADR; a limit or cap set or moved; a hook or CI file touched; a client-facing value, outcome, error code or message text added or changed. A field in the answer of an app-only tool (`_meta.ui.visibility: ["app"]`), which only the Widget's view reads, is not client-facing and goes under `## Decisions`; what the view then shows or tells the model stays a Deviation. What Artem cannot see and is not on this list goes under `## Decisions`. A kept "not asked for" finding of the Spec review is judged by the same rule. Examples: `AGENTS.md`, "Decisions".

   Once `node scripts/pr-body-check.mjs <file>` passes, open it: `gh pr create --body-file <file>`.

   Then send Artem the Deviations: every bullet of `## Deviations`. One numbered list, in Ukrainian (code, identifiers and the PR body stay English), with the PR's number and link. Per item (a brief that left one out got `?` back):
   - a short name;
   - what the PR does now, with one example of real values (a Book, a tag, a limit), never a placeholder;
   - alternative (b) on the same example;
   - `Раджу: (a)` or `(b)`, `бо` and the reason. A reason that rests on an ADR, a ticket or a comment quotes that sentence in its original language, and says so when you extend it beyond what the sentence says;
   - when (b) would change a committed RED test line (step 2): that it does, and the whole diff (b) would make, code and tests, not only the RED lines. Write the diff in the message only: edit and commit no file for it before Artem answers, so the turn ends with nothing uncommitted. An item whose (b) changes no RED line shows no diff.

   End the list with one reply line, one `<n><a|b>` per item, each filled with that item's `Раджу:` option (for three items: `1a 2b 3a`); the recommendations are already in the item text, so the line adds none. Say that Artem may type any other letters. For an item with such a diff that you recommend (a), say to add `frozen ok <1-4>` only when picking its (b); when you recommend that (b), the reply line carries `frozen ok <1-4>`, the number left for Artem. On an `app-check` ticket, add the check steps (**Hand check** below) to the same message. Then end the turn: CI waiting and other work happen after the decisions.

   **Frozen questions** go in the same message, after the Deviations: one frozen question (step 2) per `Pending Artem:` item and per item whose (b) changes a RED line (that one names the file and the option), numbered when there are several. After Deviations, the list's reply line stands for each question's own: it carries `frozen ok <1-4>` for each `Pending Artem:` item and each recommended (b) that changes a RED line, and none for an (a) recommendation. When one number would cover more than one item or file, say what it covers: no file gets a kind Artem did not type for it. With no Deviations, send the frozen questions alone and end the turn.

   With no Deviations and no pending item, send no question: without the `app-check` label, go to step 5.

   Read the answers:
   - A reply that asks anything is a question, with or without `?` or `поясни` (`7a (а що таке unknown name)`, `чому`, `а якщо ліміт 50`). Answer it, record what the reply decides for the other items, and end the turn. The merge waits for Artem's next message.
     - The item asked about stays open, even when the same reply gave it a letter or a `frozen ok <N>`: whatever the bullets below say, record, approve and apply nothing for it, and take back the line an earlier reply recorded for it (a Frozen-test item gets its `Pending Artem:` line back; a diff already applied stays until he picks otherwise). It still needs its option word, and `frozen ok <N>` where a bullet below asks for one.
     - A question tied to no item holds the merge too, with every letter in that reply recorded. A next message that asks nothing releases this hold.
   - An answer with neither option word for an item: ask that item once more.
   - `frozen ok <N>` for a pending item: write the approval in place of its `Pending Artem:` line.
   - Artem picks a (b) that has a shown diff and types no `frozen ok <N>` for it: record the letters and ask for the number again. He picks its (a): no `frozen ok` is needed.
   - Artem picks such a (b) and types the number: apply the shown diff, commit it with `CALIBRE_MCP_FROZEN_EXCEPTION` (`docs/agents/environment.md`; he has approved, so `pnpm frozen:verdict` is not run) and write its `## Frozen-test exception` item with the approval, then run step 3's `pnpm check` and `pnpm frozen:check` again.
   - Artem rejects a pending item: restore the RED lines or rework the fix, and drop the item when no RED line stays changed. A reworked change is judged by `pnpm frozen:verdict` again, and the merge waits for a typed `мерж` (step 5).
   - Artem types the answer in this thread. A decision-card press relayed from a cloud thread is not accepted on the Mac in auto mode.

   Record each as `Decided by Artem <YYYY-MM-DD>: (x) <the choice in a few words>` on a line of its own inside its bullet, then update the PR body the way guard-git allows (`docs/agents/environment.md`, "A PR body written in the gh command").

   **Hand check.** A ticket labelled `app-check` names a check only Artem can make in a running app. Send its check steps in the same message as the Deviations, or alone when there are none, and end the turn. Write its line only from a message of Artem's, on a line of its own under `## Test plan`; a question about the check itself writes none, and a question about anything else still lets you write it, and holds the merge:
   - `Hand check by Artem <YYYY-MM-DD>: done, <what Artem saw, in his words>`
   - `Hand check by Artem <YYYY-MM-DD>: skipped, <reason>; owed in #<N>`

   No session and no coordinator waives the check. On `skipped`, append the unchecked steps to the open "checks owed" issue (today #758), which `#<N>` names, and name it under `## Left undone`.

   Done when the PR is open, every Deviation bullet has its `Decided by Artem` line, every Frozen-test item its `Approved by Artem` line, an `app-check` PR has its `Hand check by Artem` line, no question of Artem's holds the merge, and the `merge-ready` check reports every Deviation decided.
5. **Merge** once every Deviation has its `Decided by Artem` line, every Frozen-test item its `Approved by Artem` line, an `app-check` ticket its `Hand check by Artem` line, `merge-ready` is green, and no question of Artem's holds the merge. This is Artem's standing rule (#728), so ask him for nothing unless a bullet below says to.
   - A question of Artem's holds the merge until a later message of his that asks nothing, with no asked-about item still open (step 4, "Read the answers"), also with every letter recorded and `merge-ready` green: that check reads the PR body, not this thread.
   - Check the body has `Code review: <sha>`. When a non-Markdown file changed after that commit, run `code-review` again first.
   - When his reply picks a diff the step 4 message showed, it approves that diff. When the changes made for his answers that were not your recommendation (a rejected pending item is such an answer) differ from what was shown, the diff he decided on is not the diff that would merge: a changed line that was not shown, or a shown line that is missing or different (a formatter reflow counts). A change for an item that showed no diff was not shown, and neither was one made for a free-text answer. The `update-branch` merge commit and PR body edits do not count. Then show him the changed diff, ask for a typed `мерж` once, and end the turn. The approval is his own message in this thread; quote it. When the only `мерж` you have seen is a relayed quote, say that his own message arrives next, do not ask him to repeat it, and wait for it: asking again cost three repeats (retro 27).
   - Update the branch, so CI runs on the current `main` (a PR green on a stale base once left `main` red for 32 h): note the head sha (`gh api repos/{owner}/{repo}/pulls/<N> --jq .head.sha`), then `gh api -X PUT repos/{owner}/{repo}/pulls/<N>/update-branch`. The old head's green checks still show for a moment, so read the sha again until it differs. HTTP 422 "no new commits on the base branch" means the branch is current. The merge commit needs no new `code-review`.
   - Wait in the foreground: `gh pr checks <N> --watch --required` with Bash `timeout: 600000`. When the call times out, or reports no checks on the new head yet, run it again. A background watch ends the turn before CI does (CI takes 2 to 3 minutes).
   - When a required check fails, `git pull origin <branch>` (the update added a commit), fix it on the branch, run `code-review` again, report it to Artem and end the turn: the next merge attempt waits for his reply.
   - Merge once the required checks pass: `gh pr merge <N> --squash`, never `--auto` (GitHub would merge later with no hook looking). When GitHub refuses because `main` moved again, update the branch again. When the Mac blocks the merge (auto mode with no `autoMode.allow` entry), say so in one line and stop: no retry, no way around it.
   - When the PR added or changed a file in `.github/workflows/`, get one real run with the workflow's own trigger after the merge and report its result in this thread: a workflow that is not a required check can fail at startup and leave every PR green. For `deviation-shadow.yml` (`pull_request_target`) that means editing the body of an open PR (add an HTML comment, which keeps its text), not `workflow_dispatch`. With no open PR, say plainly "first run not checked yet".
   - Then run `pnpm -s desktop --after-merge` from this worktree. It builds `origin/main` into the main checkout, which every session's hooks and skills and Claude Desktop run, or prints why it skipped (`docs/agents/environment.md`). A command the Mac blocks is handled like a blocked merge.

   Done when you have reported, in one reply, the merge commit; unless Artem typed one, the line "merged without a typed `мерж`, by the standing rule of #728"; when a workflow file changed, the first run's result or "first run not checked yet"; "built `<sha>`" or "skipped: <reason>" from `pnpm desktop` (a failed build: its error line), with the line that restarting Claude Desktop (or the `calibre-next` connector) stays with him; and that `pnpm worktree:clean` in his terminal removes this worktree once this session ends.

A further change starts a new thread once the PR is merged: when Artem asks for one here, say so, ask for a fresh thread and edit nothing in this session. A small change in an old, large context cost more than twice a fresh session.

## Pruning

Drop a step when the briefs carry the flow again, or when a relayed command arrives as a real slash command (the hook ticket filed with #555).

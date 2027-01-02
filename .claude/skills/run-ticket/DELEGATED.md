# A ticket labelled `delegated`

ADR-0068: a choice you and the `delegation-reviewer` agree on is decided without Artem. Read the _Decision_ of ADR-0069
before the first edit: the stop-list, what is no hit, the two limits you may raise and the cost of evals, which you
name before a run. This page replaces only the parts of steps 2, 4 and 5 that wait for him. Everything else in
`SKILL.md` holds, and `app-check` and `hitl` steps stay his.

It applies when every issue the PR closes has the label. Artem alone sets it. `Decided by Artem` and `Approved by
Artem` stand for words he typed; yours say `by delegation`.

## Ask the reviewer

Each time, launch a new agent with the Agent tool, `subagent_type: "delegation-reviewer"`: one that answered before
defends its answer. First write the diff to a file:

```bash
mkdir -p reports/delegation && git diff origin/main...HEAD -- . ':!pnpm-lock.yaml' ':!test/fixtures/content-server' > reports/delegation/pr.diff
```

The prompt is this input and nothing else. Your recommendation, your suggested kind and your doubts stay out of it:

```
<ticket>title, body and comments from gh issue view <n> --json title,body,comments</ticket>
<pr_body>the body file</pr_body>
<diff_file>the absolute path of pr.diff</diff_file>
```

It answers in JSON: per item `agree`, or `stop` with a stop-list number or `null` for a disagreement, and `unlisted`,
what the body leaves out. Each stop and each finding has a `wayOut`: the change after which it would agree, or `null`.
When the answer does not parse or misses an item, ask a new one once. Items still without an answer, or a session that
has no such agent, go to Artem.

## Step 2: a RED line that `pnpm frozen:verdict` stops

- **Artem**, as step 2 says: the meaning of the acceptance criterion changed (kind 4); the change adds `.skip`,
  `.only` or `.todo`; or the verdict exits 2.
- **The reviewer** otherwise. Leave the edit staged and uncommitted, and write the diff with
  `git diff --cached $(git merge-base origin/main HEAD)` and the same paths. In place of `<pr_body>` send
  `<frozen_item>`: the file, the old line, the new line and why.
  - `agree`: commit with `CALIBRE_MCP_FROZEN_EXCEPTION`. The item's approval is
    `Approved by delegation <YYYY-MM-DD>: kind <N> <reason>`, with the reviewer's kind.
  - `stop`: take the edit back. With a way out you take, make that change, and when it edits the RED line too, ask a
    new reviewer once. Otherwise ask Artem, as step 2 says, with the reviewer's reason in the question.

A change that **may wait** gets its `Pending Artem:` line as before, and the reviewer answers it in step 4.

## Step 4: the Deviations

1. Make the PR do what you recommend, so that (a) is always what the diff shows, and let each bullet name the option
   not taken.
2. Write the body file, and ask the reviewer before you open the PR.
3. **Rework** what it stopped and what it found outside the lists, as the next section says, until nothing is left to
   rework or two rounds are done.
4. Write the lines for what the last reviewer agreed on, each on a line of its own inside its bullet:
   - `Decided by delegation <YYYY-MM-DD>: (a) <the choice in a few words>; reviewer: <its why>`
   - `Approved by delegation <YYYY-MM-DD>: kind <N> <reason>`, in place of the `Pending Artem:` line
5. Under `## Test plan` write `Delegation review: <sha>, <n> agreed, <n> stopped`, with the commit the reviewer read.
6. Open the PR. With nothing stopped, send no question and go to step 5.
7. Send Artem what is left, and only that, in step 4's format, with the reviewer's reason and its way out, when there is
   one, in each item. The PR stays open and the turn ends. His answer is recorded in his name; the other items keep their lines.

Done when every Deviation has a `Decided by` line and every Frozen-test item an `Approved by` line, Artem's or by
delegation.

### A round of rework

Go through every `stop` and every `unlisted` finding of one answer, then make the changes together:

- **Found outside the lists:** add it to the section it belongs in, unless the change below removes it. One you hold to
  be wrong goes to Artem, since then the two of you disagree.
- **A disagreement** (`stopList: null`): take the way out, or keep your option. Take it when its case is real, also when
  your option is as good; what you keep goes to Artem.
- **A stop-list hit:** take the addition out when every acceptance criterion holds without it, or repair what caused the
  hit. The way out is the reviewer's proposal for that; a better one of yours is as good. Only what the ticket cannot do
  without goes to Artem.
- **No way out** (`null`) and nothing to take out or repair: it goes to Artem.

An item that goes to Artem stays as it is while you rework the others, and stays his when a later reviewer agrees with
it. For each change, write a line in
`reports/delegation/rework.md` (gitignored): the round, `option taken` or `left out`, what the PR had before, what it has
now. The comment after the merge is written from it.

Then make the body true again: a bullet whose option changed says what the PR does now and names the earlier option as
the one not taken; a bullet whose addition is gone is deleted. When code changed, run step 3 on it (`code-review`,
`pnpm check`, `pnpm frozen:check`) and commit; a RED line goes through step 2. Write a new diff and ask a new reviewer
about the whole body. That is one round, a round that changed only the body too. After the second, whatever the new
reviewer stops or finds goes to Artem.

Done when the last reviewer read the body and the code as they are now, and each of its stops is one that goes to Artem.

## Step 5: the merge

A line by delegation counts as Artem's does in step 5's conditions. Before the merge, check two more things:

- **The reviewer read this code.** When a file other than Markdown changed after the `Delegation review:` commit, ask
  a new reviewer about the whole body, as in step 4. Its lines replace the ones by delegation. An item it now stops
  loses its line and is reworked while the PR has a round left, else it goes to Artem; a line of Artem's stays. The
  `update-branch` merge commit does not count.
- **No brake.** `gh issue list --state all --label delegation-stopped --json number` prints `[]`, and the newest
  finished CI run on `main` succeeded: `gh run list --workflow ci.yml --branch main --status completed --limit 1
  --json conclusion,headSha`. Otherwise, or when a lookup fails, leave the PR open, tell Artem which of the two it is
  and end the turn.

After the merge, add one comment to the issue "Delegated decisions"
(`gh issue list --state all --search '"Delegated decisions" in:title' --json number,title`), when the PR holds a line
by delegation or `reports/delegation/rework.md` holds one:

```
<PR link>: <its title>
- D1, <short name>: <the choice>. Not taken: <the other option>.
- F1, <test file>: kind <N>, <reason>. Not taken: <the old line kept>.
- Reviewer's option taken, <short name>: <what the PR does now>. Before: <what it had>.
- Left out, <short name>: <why>. Before: <what the PR had>.
```

In the final reply, the line about the standing rule of #728 becomes "merged by delegation (ADR-0068)", with the number
of decisions taken that way and a link to the comment.

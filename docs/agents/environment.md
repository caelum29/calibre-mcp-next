# Worktrees and the environment

- **Setup:** `pnpm worktree:setup` installs the locked dependencies when
  `node_modules/.pnpm/lock.yaml` is missing or differs from `pnpm-lock.yaml`, links the Test library
  and `.env` and prints what the machine has. The SessionStart hook runs it under the same condition,
  and pnpm itself installs before running a script in a stale checkout (`verifyDepsBeforeRun`).
  `mise install` gives the pinned Node and pnpm.
- **A worktree shares the git history and nothing else.** `node_modules` is its own. Gitignored
  files stay in the main checkout: the Test library (`assets/test-library/`) and `.env` are
  symlinked by the setup script.
- **Converter binaries:** install poppler with `brew install poppler` for the `pdftotext` tests.
- **Configuration is plain environment variables.** An MCP client passes them in its server config.
  For local runs copy `.env.example` to `.env` (gitignored): `pnpm dev`, `pnpm start` and
  `pnpm record:fixtures` load it through Node's `--env-file-if-exists`, and a variable already set
  in the shell wins. The setup script links the main checkout's `.env` into a worktree.
- **Claude Code hooks** (`.claude/settings.json`) format and lint each edited file, refuse git
  commands that bypass review or discard work (force-push, push to `main`, `--no-verify`,
  `reset --hard`, `clean -f`, a whole-tree `checkout`/`restore` of `.` or `:/`, `checkout -f`),
  refuse running prettier (this repo formats with `pnpm exec oxfmt <files>`), refuse a recursive `cp` of `assets/test-library` that keeps its symlink, so a write to the copy would change the real library (use `cp -RL`; #834), refuse an agent's read of an env file (`.env` or `.env.<suffix>`, not `.env.example`: a Read or Grep call on one, or `cat`, `sed`, `grep`, `rg`, `head`, `tail`, `awk`, `less`, `more`, `source` or `.` taking one as input; `grep -o '^[A-Z_]*=' <env file>` or `grep -oE '^[A-Z_]+=' <env file>` lists the variable names; a script that opens the file and a file added to a prompt with `@` are not covered), refuse a Remote Control `send_message` report to Artem that is not written in Ukrainian (fewer than half
  of its plain words outside code are Cyrillic; status checklists and short acks pass), refuse a
  `gh pr create` or `gh pr edit` whose body (`--body-file`/`-F`, its `$VAR`s expanded from the same
  command or the hook's environment, or a heredoc or quoted `--body`, or a body file the same
  command writes from a quoted heredoc, as below) fails CI's PR body check
  (`node scripts/pr-body-check.mjs <file>` runs it yourself; both read the closed issues through `gh`
  for the Old code verdicts, and when `gh` cannot, they print one line and skip that part, while CI
  fails), or that the hook cannot read before the command runs (the command writes the file first in any
  other way, an unknown variable, `--body "$B"`, stdin, a missing file: write the body to a file,
  then run gh on its absolute path as a command of its own). That check includes the format of a
  `## Frozen-test exception` section: it names a test file, and each list item that names one holds
  `Approved by Artem <YYYY-MM-DD>: kind <N> <reason>`, or `Pending Artem: <why>` while the change waits
  for it; whether those are the changed RED lines stays with `frozen-red-tests`. In a ticket labelled
  `delegated`, ADR-0068 says who decides and approves ("Delegated tickets" below).
  The hooks also refuse a `git push` or `gh pr edit` whose PR is
  already merged or closed with none open (looked up through `gh` in at most 5 s; a failed lookup lets
  the command through with a note), refuse a merge (`gh pr merge`, or a `gh api` PUT to
  `…/pulls/<N>/merge`) whose PR body has no `Code review: <sha>` line under `## Test plan`, whose
  branch's own commits changed a file other than Markdown (`*.md`) after that commit (a merge of
  `origin/main` does not count), or whose body holds a Deviation without a
  `Decided by Artem <YYYY-MM-DD>: …` line or a Frozen-test exception item still `Pending Artem:` (a failed lookup lets the merge through with a note to the
  agent, unless the body holds a delegation line; a merge it checked and allows leaves the agent the line
  `guard-git: PR #N checked: review <sha>, <n> Deviations decided`), refuse turning auto-merge on
  with no lookup (#409: `gh pr merge --auto` in any spelling, or a `gh api graphql` call whose query
  holds `enablePullRequestAutoMerge`, given in the command, a heredoc or a file it can read; GitHub
  would merge later with no hook looking: wait for CI in the background, then run `gh pr merge <N>`
  without `--auto`), and run `pnpm check` when a session stops with uncommitted code
  changes. That check covers uncommitted changes only and does not run twice on the same files, so
  throwaway code with red tests (a prototype on a branch that never merges) is committed there.
- **A PR body written in the gh command** passes guard-git in one form (#346): `cat > <f> <<'EOF'` on a
  line of its own, outside any block or parentheses, with a quoted delimiter, as the one write to `<f>`;
  then at most `git` commands without a command or process substitution that do not name `<f>`, where
  a git command's output may be piped into `tail` or `head` with options only (`git push 2>&1 | tail -3`:
  no file operand, no redirect, #367); then `gh pr create --body-file <f>` on a line after `EOF`. An
  unquoted delimiter (`<<EOF`) is refused, because the shell would expand the backticks and `$…` of the
  body: the refusal says to quote it (`<<'EOF'`). For anything else write the file in a command of its own.
- **The `merge-ready` CI job** (`.github/workflows/merge-ready.yml`) runs the same check as guard-git's
  merge rule on every PR, drafts too, so a merge with the GitHub button or from a cloud thread is held.
  It runs `scripts/merge-ready.mjs` from the PR head and stays red until the body has its
  `Code review:` line, no file other than Markdown changed after that commit, each Deviation is
  decided and no Frozen-test exception item is pending; editing the body re-runs it, `gh pr ready` does not (nothing it reads changes, #437). A PR
  by `dependabot[bot]` passes with a one-line note. A PR that closes an `app-check` issue also needs
  Artem's hand check on a line of its own, outside code and comments, in the job and in guard-git alike
  (#759): `Hand check by Artem <YYYY-MM-DD>: done, <what Artem saw>` or `…: skipped, <reason>; owed in
  #<N>`. When a closed issue cannot be read, the job fails and guard-git lets the merge through with a
  note, unless the body holds a delegation line. The check reads text: it closes forgotten lines, not a forged decision. It is required once Artem adds `merge-ready` and `frozen-red-tests` to the
  required checks of the `protect main` ruleset (the agent's token gets 403 there).
- **The Figures golden run** ([ADR-0058](../adr/0058-figures-are-a-slice-of-their-own-in-two-parts.md), #964):
  CI has no book file of the Test library and skips the open tier, so a PR that changes a file of `src/` with
  the word "figure" or "figures" in its path needs a `## Figures golden set` section, in the job and in
  guard-git alike: the `Open tier: PASS` line and the `Local tier:` line with its table, as
  `pnpm figures:golden` prints them on the Mac ([README](../../test/eval/figures/README.md)).
- **Delegated tickets** ([ADR-0068](../adr/0068-a-delegated-ticket-merges-on-a-session-and-a-reviewer.md),
  #1010; the stop-list, the way out and when the brake is set are in
  [ADR-0069](../adr/0069-a-delegated-pr-waits-only-for-what-cannot-be-left-out.md)). Two lines count beside
  Artem's own, only when the PR body closes at least one issue and every one it closes has the label `delegated`:
  - `Decided by delegation <YYYY-MM-DD>: (<letter>) <choice>; reviewer: <why>` in a Deviation, read by the
    merge check (guard-git and `merge-ready`);
  - `Approved by delegation <YYYY-MM-DD>: kind <1-3> <reason>` in a Frozen-test exception, read by the frozen
    check. `pnpm frozen:check --pr-body <file>` reads the labels through the body's `Closes #N`, so it works
    before the PR exists. Kind 4 waits for Artem, and so does a file to which the branch adds `.skip`, `.only` or `.todo`.

  A closed issue that cannot be read refuses a PR with such a line, in guard-git too. **The brake:** while any
  issue, open or closed, has the label `delegation-stopped`, or when that cannot be read, both merge checks
  refuse a PR that holds such a line or closes a `delegated` issue. Setting the label does not re-run
  `merge-ready`: guard-git reads it at the merge, and the branch update before a merge re-runs CI, but a merge
  with the GitHub button on an older green run passes. The checks read text: they cannot prove that the
  reviewer ran.

- **The `Deviation shadow` CI job** (`.github/workflows/deviation-shadow.yml`, #598) labels a PR's
  `## Deviations` and `## Frozen-test exception` items with the classifier frozen at `963034e0`
  (`pnpm deviation-classify <pr>`, the same `claude -p` call as `pnpm deviation-backtest label`, on opus,
  which is scored, and sonnet, which is not). It runs on `pull_request_target`, so the workflow and the
  rubric come from `main` and it never runs the PR's code, only for PRs from branches of this repository.
  It skips a body with no item, and one whose Deviation already holds a `Decided by Artem` line, so the
  labels freeze on the head before Artem's first decision. A Frozen-test item's `Approved by Artem` line
  does not skip: a stopping change has it before the PR opens. The labels leave the job only as
  an artifact encrypted with `age` (installed from its release binary, checksum pinned in the workflow) to
  the repository variable `DEVIATION_SHADOW_AGE_RECIPIENT`: a workflow artifact
  `deviation-shadow-<pr>-<head sha>` with `opus.json.age` and `sonnet.json.age`, kept 90 days; the newest
  one of a PR counts. Artem decrypts one with `gh run download <run id> -n <name>`, then
  `age -d -i <identity file> opus.json.age`. The job authenticates with the repository secret
  `CLAUDE_CODE_OAUTH_TOKEN` (`claude setup-token`, valid one year, set 2026-12-12); a failed
  authentication, an unset or refused recipient, or a changed rubric is a `::error::` line, and the log
  says only how many items each model labelled. It never decides a merge (`continue-on-error`, not a
  required check). `pnpm deviation-classify <pr> --dry-run` prints the classifier input's sha256 and size
  with no token. For the parity check, run the workflow by hand (`gh workflow run deviation-shadow.yml
  -f pr=<n>`) on a decided backtest PR: it labels again under a `parity-` artifact. Pick PRs whose
  `--dry-run --parity` hash equals the `input` of their `docs/deviation-backtest/labels/opus/<n>.json`
  (57 of the 65 labelled ones on 2026-12-12; the other 8 had their Deviation text edited with the
  decision).
- **Scoring the live shadow** (#599): `pnpm deviation-shadow fetch --labels <dir> --identity <age key file>`
  (or `DEVIATION_SHADOW_AGE_IDENTITY`) decrypts each PR's newest artifact into `<dir>/<pr>.json` (opus) and
  `<dir>/sonnet/<pr>.json`. It refuses a folder inside the repository, and keeps a file labelled later, or
  one with verdicts over a run that gave none. `pnpm deviation-shadow --labels <dir>` prints the report
  against the exit rule of #590. It shows and scores labels only for PRs whose every item is decided, and
  exits 0 whatever the verdict.
- **Each session gets its own worktree.** A Remote Control session starts in the main checkout,
  and Claude Code creates a worktree for it under `.claude/worktrees/<name>`: the session switches
  that worktree to a fresh `origin/main` and works there, never in the main checkout, which holds
  the build Claude Desktop runs (`dist/main.js`, #313). Parallel tickets are told apart by branch.
  `pnpm worktree:clean` removes the merged, clean ones no live session holds; Artem runs it in his own
  terminal, and without one (an agent, a pipe) it is a dry run (#347).
- **`pnpm desktop [<ref>]` is the only way to change the main checkout** (#313): it refuses uncommitted
  or untracked files there, fetches, switches it detached to the ref (default `origin/main`) and
  rebuilds `dist/`. For a hands-on check of a branch in Desktop, Artem runs
  `pnpm desktop origin/<branch>` before the check and `pnpm desktop` after the merge; both always
  build. Hook files are read from the main checkout too, so until the next build every session runs
  that ref's hooks and loads that ref's skills. The SessionStart hook warns a session that works in the main
  checkout itself, and every session when the main checkout is behind the last fetched `origin/main`.
  When `.claude/skills` differs between the two, behind or not, it also names each differing skill:
  read it from your worktree with the Read tool, once the worktree is on a fresh `origin/main` (#833).
- **A ticket session runs `pnpm desktop --after-merge`** after its own merge (`run-ticket` step 5,
  #879). It builds `origin/main`, or prints one `skipped:` line, exits 0 and leaves the main checkout
  as it was when: another worktree (not the main checkout) has a live session and uncommitted or
  untracked files, or commits not shown to be on `main` (judged as `pnpm worktree:clean` judges them); the main checkout holds a
  commit that is neither on `origin/main` nor in a merged PR (a build under a hand check: an open PR,
  or a branch with no PR); or it cannot tell, because `origin` cannot be fetched, GitHub does not
  answer or a worktree or its session lock cannot be read (a worktree whose folder was deleted by hand: `git worktree prune`).
  A main checkout with uncommitted files and any other failed step exit 1, as in `pnpm desktop`.
- **One session per worktree.** The SessionStart hook lists each session in
  `$(git rev-parse --git-dir)/claude-sessions.json` with the pid of its Claude Code process, and
  warns a session that starts where another live one works: leave that worktree's branch and files
  alone and tell Artem; a new session gets a worktree of its own. While another live session is
  listed, the Stop hook skips `pnpm check`, since the changes may be its own.
- **Hooks resolve the checkout of the edited file**, not `CLAUDE_PROJECT_DIR` (the checkout the
  session started in, which holds every worktree under `.claude/worktrees/`). If a hook reports an
  oxlint config error, run `pnpm lint` yourself: it is the source of truth.
- **A git pre-commit hook** (`.githooks/pre-commit`, enabled through `core.hooksPath`) formats the
  staged files and re-stages them, and refuses the commit on lint errors. It also catches files
  edited through Bash, which the edit hook never sees. A partially staged file (and any file in
  `git commit <path>`) is only checked: format and stage it yourself. Without `node_modules` the
  hook lets the commit through with a note.
- **The pre-commit hook refuses a staged edit to a RED test line** (a line a
  `test(<scope>): failing test for #<n>` commit on the branch added, ADR-0014) when the commit
  stages a test file. It compares the staged index with the branch's RED commits since
  `origin/main` (without `origin/main` it prints a notice and checks nothing; CI still does), and
  amending the RED commit is checked too. For a real exception, commit with
  `CALIBRE_MCP_FROZEN_EXCEPTION=<file>[,<file>…]` (`--no-verify` is refused) and add a
  `## Frozen-test exception` section to the PR body: one bullet per file, with why and
  `Approved by Artem <YYYY-MM-DD>: kind <N> <reason>`. `N` is Artem's own kind of change (#600): 1 moved
  word for word, 2 a bug in the test itself, 3 adapted to the code or to another feature, 4 the meaning of
  the acceptance criterion changed. Artem gives the approval and the number,
  or a reviewer does for kinds 1 to 3 ("Delegated tickets" above).
- **When Artem is asked** (#724): with the change staged, `pnpm frozen:verdict` judges it.
  - **May wait** (exit 0): each RED line it changes or removes lies outside every `expect` call, read from
    `expect` through its last matcher in the file as the RED commit wrote it. Commit, write
    `Pending Artem: <why>` in the bullet in place of the approval, and Artem approves before the merge.
    guard-git opens the PR on a pending bullet; `pnpm frozen:check --pr-body <file>`, the
    `frozen-red-tests` job and the merge check refuse it until the approval stands there.
  - **Stop** (exit 1): a line is inside an `expect` call (or a copy of it is: equal lines cannot be told
    apart), a test file does not parse, or the change adds `.skip`, `.only` or `.todo`. Artem approves
    before the commit. Exit 2 (git failed) is no verdict: treat it as stop.
- **The pre-commit hook checks the worktree the commit runs in**, whichever `.githooks` git starts:
  it runs that worktree's own `pre-commit.mjs` (or the started copy's, when the worktree's branch
  predates it) on that worktree's staged files with its `node_modules`.
  `core.hooksPath` can come from two writers. `pnpm worktree:setup` sets the relative `.githooks`
  in the config all worktrees share. Claude Code, when it creates a `.claude/worktrees/*` worktree,
  rewrites it to the main checkout's absolute `.githooks`, in the shared config or in that
  worktree's `config.worktree` (which wins). The setup script prints the value in effect with its
  scope and leaves an override alone. To see every value and where it comes from, run
  `git config --show-origin --show-scope --get-all core.hooksPath` inside the worktree.
- **`sd` exits 0 when nothing matches**, so a multi-line or exact pattern that misses changes
  nothing and reports success. For exact or multi-line replacements use Edit, or a Python replace
  that asserts the old text is present.
- **A running Calibre GUI blocks `calibredb` and `calibre-server`**, even for another library. It
  matters only when rebuilding the Test library.
- **Review subagents run on Sonnet** (the `code-review` skill's sub-agents) at the session's effort, set by
  Artem's personal file `~/.claude/agents/general-purpose.md` (`model: sonnet`), which redefines the built-in
  `general-purpose` agent; an Opus session does not change that (#531).

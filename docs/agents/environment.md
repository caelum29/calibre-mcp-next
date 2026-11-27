# Worktrees and the environment

Reached from the root `AGENTS.md`. Read it when setting up a worktree, when a hook or the
pre-commit check misbehaves, or when a local run needs configuration.

- **Setup:** `pnpm worktree:setup` installs the locked dependencies when
  `node_modules/.pnpm/lock.yaml` is missing or differs from `pnpm-lock.yaml`, links the Test library
  and `.env` and prints what the machine has. The SessionStart hook runs it under the same condition,
  and pnpm itself installs before running a script in a stale checkout (`verifyDepsBeforeRun`).
  `mise install` gives the pinned Node and pnpm.
- **A worktree shares the git history and nothing else.** `node_modules` is its own. Gitignored
  files stay in the main checkout: the Test library (`assets/test-library/`) and `.env` are
  symlinked by the setup script.
- **Converter binaries:** install poppler with `brew install poppler` for the `pdftotext` tests;
  `ebook-convert` comes with Calibre.
- **Configuration is plain environment variables.** An MCP client passes them in its server config.
  For local runs copy `.env.example` to `.env` (gitignored): `pnpm dev`, `pnpm start` and
  `pnpm record:fixtures` load it through Node's `--env-file-if-exists`, and a variable already set
  in the shell wins. The setup script links the main checkout's `.env` into a worktree.
- **Claude Code hooks** (`.claude/settings.json`) format and lint each edited file, refuse git
  commands that bypass review (force-push, push to `main`, `--no-verify`, `reset --hard`,
  `clean -f`), and run `pnpm check` when a session stops with uncommitted code changes.
- **Hooks resolve the checkout of the edited file**, not `CLAUDE_PROJECT_DIR` (the checkout the
  session started in, which holds every worktree under `.claude/worktrees/`). If a hook reports an
  oxlint config error, run `pnpm lint` yourself: it is the source of truth.
- **A git pre-commit hook** (`.githooks/pre-commit`, enabled by `pnpm worktree:setup` through
  `core.hooksPath`, which all worktrees share) formats the staged files and re-stages them, and
  refuses the commit on lint errors. It also catches files edited through Bash, which the edit hook
  never sees. A partially staged file (and any file in `git commit <path>`) is only checked: format
  and stage it yourself. Without `node_modules` the hook lets the commit through with a note.
- **A running Calibre GUI blocks `calibredb` and `calibre-server`**, even for another library. It
  matters only when rebuilding the Test library.

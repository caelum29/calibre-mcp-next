# Guard agents' file edits through Bash

The project adds no hook or rule that steers agents away from editing files through Bash
(heredocs, `sed`, short scripts) toward the Edit tool, and does not limit the share of such edits.

## Why this is out of scope

What matters is that every edit is formatted and linted before it reaches a commit, whichever
tool made it. Two existing checks cover that: the git pre-commit hook formats and lints the
staged files (#79, see "Worktrees and the environment" in [AGENTS.md](../AGENTS.md)), and the
Stop hook runs `pnpm check` when a session ends with uncommitted code changes. Retro 4 found
both firing in the threads that edited through Bash. A tool-choice rule would add friction
without catching anything those checks miss.

## Reopen if

- A file edited through Bash reaches a PR unformatted or unlinted.
- Reviewing Bash edits becomes a concrete readability problem.

## Prior requests

- #109: "Agents edit files through Bash heredocs far more than with Edit"

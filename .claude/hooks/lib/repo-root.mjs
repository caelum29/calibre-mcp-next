// Finds the git checkout a path belongs to. CLAUDE_PROJECT_DIR is the checkout the session was
// started in; a git worktree lives under it (.claude/worktrees/), so a hook that trusts it lints and
// formats worktree files with the main checkout's config and node_modules.
import { spawnSync } from "node:child_process";
import { existsSync, statSync } from "node:fs";
import { dirname } from "node:path";

/** Top-level directory of the checkout that holds `path` (a file or a directory), else `fallback`. */
export function repoRoot(path, fallback) {
  const start = existsSync(path) && statSync(path).isDirectory() ? path : dirname(path);
  if (!existsSync(start)) return fallback;
  const top = spawnSync("git", ["rev-parse", "--show-toplevel"], { cwd: start, encoding: "utf8" });
  return top.status === 0 && top.stdout.trim() !== "" ? top.stdout.trim() : fallback;
}

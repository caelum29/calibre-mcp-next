// Stop hook: when the session ends with uncommitted changes to code or config, run `pnpm check` (10 s
// on an idle Mac, 2 to 3 minutes on a busy one) and send failures back to the agent (exit 2) so it does
// not report "done" on red. It blocks once per stop: on the retry `stop_hook_active` is true.
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { currentTree, lastResult, storeResult } from "./lib/checked-tree.mjs";
import { repoRoot } from "./lib/repo-root.mjs";
import { otherSessions } from "./lib/session-lock.mjs";

const PATHS = ["src", "test", "package.json", "pnpm-lock.yaml", "tsconfig*.json", "*.config.ts", "mise.toml", ".nvmrc"];

const input = JSON.parse(readFileSync(0, "utf8"));
// The session's own checkout: in a git worktree that is not CLAUDE_PROJECT_DIR.
const cwd = input.cwd ?? process.cwd();
const root = repoRoot(cwd, process.env.CLAUDE_PROJECT_DIR ?? cwd);
if (input.stop_hook_active) process.exit(0);

const status = spawnSync("git", ["status", "--porcelain", "--", ...PATHS], { cwd: root, encoding: "utf8" });
if (status.status !== 0 || status.stdout.trim() === "") process.exit(0);

// another live session in the worktree: the changes may be its work (#264)
const [other] = typeof input.session_id === "string" ? otherSessions(root, input.session_id) : [];
if (other !== undefined) {
  process.stderr.write(
    `check-on-stop: pnpm check skipped: session ${other.id} also works in this worktree (since ${other.since}), so the changes may be its own.\n`,
  );
  process.exit(0);
}

const tree = currentTree(root);
const last = tree === undefined ? undefined : lastResult(tree);
if (last !== undefined) {
  // the agent got the failures at the stop that found them; this line is for Artem
  if (last !== 0) {
    const systemMessage =
      "check-on-stop: pnpm check already failed on these files and was not run again. After a flaky failure, run it by hand.";
    process.stdout.write(JSON.stringify({ systemMessage }));
  }
  process.exit(0);
}

const check = spawnSync("pnpm", ["check"], { cwd: root, encoding: "utf8" });
// a check that was cut off (status null) says nothing about the files
if (tree !== undefined && check.status !== null) storeResult(tree, check.status);
if (check.status !== 0) {
  const tail = `${check.stdout}${check.stderr}`.split("\n").slice(-60).join("\n");
  process.stderr.write(
    `pnpm check fails on the uncommitted changes. Fix it, or say what is still red. Throwaway code on a branch that never merges: commit it, this hook checks only uncommitted changes.\n${tail}`,
  );
  process.exit(2);
}

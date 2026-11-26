// Stop hook: when the session ends with uncommitted changes to code or config, run `pnpm check`
// (about 10 s) and send failures back to the agent (exit 2) so it does not report "done" on red.
// It blocks once per stop: on the retry `stop_hook_active` is true and the session may end.
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { repoRoot } from "./lib/repo-root.mjs";

const PATHS = ["src", "test", "package.json", "pnpm-lock.yaml", "tsconfig*.json", "*.config.ts", "mise.toml", ".nvmrc"];

const input = JSON.parse(readFileSync(0, "utf8"));
// The session's own checkout: in a git worktree that is not CLAUDE_PROJECT_DIR.
const cwd = input.cwd ?? process.cwd();
const root = repoRoot(cwd, process.env.CLAUDE_PROJECT_DIR ?? cwd);
if (input.stop_hook_active) process.exit(0);

const status = spawnSync("git", ["status", "--porcelain", "--", ...PATHS], { cwd: root, encoding: "utf8" });
if (status.status !== 0 || status.stdout.trim() === "") process.exit(0);

const check = spawnSync("pnpm", ["check"], { cwd: root, encoding: "utf8" });
if (check.status !== 0) {
  const tail = `${check.stdout}${check.stderr}`.split("\n").slice(-60).join("\n");
  process.stderr.write(`pnpm check fails on the uncommitted changes. Fix it, or say what is still red:\n${tail}`);
  process.exit(2);
}

// Asks `gh` for JSON with a time limit, for the guard-git rules that look a PR up (#264, #280). A
// failure is a value: each rule lets the command through then, so the hook never blocks offline work.
import { spawnSync } from "node:child_process";

const TIMEOUT_MS = 5000;

/** The parsed JSON `gh` prints for `args` in `cwd`, or `{ failed }` with the reason. */
export function gh(args, cwd) {
  const run = spawnSync("gh", args, { cwd, encoding: "utf8", timeout: TIMEOUT_MS });
  if (run.error?.code === "ETIMEDOUT") return { failed: `gh did not answer in ${TIMEOUT_MS / 1000} s` };
  if (run.error) return { failed: run.error.message };
  if (run.status !== 0) return { failed: run.stderr.trim().split("\n")[0] || `gh exited with ${run.status}` };
  try {
    return { value: JSON.parse(run.stdout) };
  } catch (error) {
    return { failed: `gh printed no JSON: ${error.message}` };
  }
}

/** `gh` arguments that name `repo`, when a command names one. */
export const repoArgs = (repo) => (repo === undefined ? [] : ["--repo", repo]);

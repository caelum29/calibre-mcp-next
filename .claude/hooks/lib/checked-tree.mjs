// Remembers, for the Stop hook, the files its last `pnpm check` ran on and how it ended, so files that
// have not changed since are not checked twice. Stored in the worktree's own git dir, never committed.
import { spawnSync } from "node:child_process";
import { copyFileSync, existsSync, readFileSync, rmSync, statSync, utimesSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const RESULT_FILE = "check-on-stop.json";
const INDEX_FILE = "check-on-stop.index";

/** What git prints for `args` in `root`, or undefined when it fails. */
function gitOutput(root, args, env = process.env) {
  const run = spawnSync("git", args, { cwd: root, env, encoding: "utf8" });
  return run.status === 0 ? run.stdout.trim() : undefined;
}

/** Copies a git index with its time: git rereads a file edited in the second the index was written. */
function copyIndex(from, to) {
  copyFileSync(from, to);
  const { atime, mtime } = statSync(from);
  utimesSync(to, atime, mtime);
}

/**
 * The git tree of every file in the checkout at `root`, uncommitted and untracked ones included, with
 * the git dir it belongs to; undefined when git cannot tell. Built in an index of its own, so what
 * the session has staged stays as it is.
 */
export function currentTree(root) {
  const gitDir = gitOutput(root, ["rev-parse", "--absolute-git-dir"]);
  if (gitDir === undefined) return undefined;
  const index = join(gitDir, INDEX_FILE);
  try {
    // starting from the session's index spares git from hashing every unchanged file again
    if (existsSync(join(gitDir, "index"))) copyIndex(join(gitDir, "index"), index);
    const env = { ...process.env, GIT_INDEX_FILE: index };
    if (gitOutput(root, ["add", "-A"], env) === undefined) return undefined;
    const tree = gitOutput(root, ["write-tree"], env);
    return tree === undefined ? undefined : { gitDir, tree };
  } catch {
    return undefined;
  } finally {
    rmSync(index, { force: true });
  }
}

/** How the last check ended (its exit status) when it ran on this very `tree`, else undefined. */
export function lastResult({ gitDir, tree }) {
  try {
    const last = JSON.parse(readFileSync(join(gitDir, RESULT_FILE), "utf8"));
    return last.tree === tree ? last.status : undefined;
  } catch {
    return undefined;
  }
}

/** Stores the exit status of a check that ran to its end on `tree`. */
export function storeResult({ gitDir, tree }, status) {
  try {
    writeFileSync(join(gitDir, RESULT_FILE), JSON.stringify({ tree, status }));
  } catch {
    // without the record the next stop only checks once more
  }
}

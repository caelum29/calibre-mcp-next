// What git, GitHub and the session locks say about this repository's worktrees, read for
// `pnpm worktree:clean` (#347) and `pnpm desktop --after-merge` (#879), so both judge the same facts.
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { gh } from "./gh-json.mjs";
import { liveSessions } from "./worktree-lock.mjs";

/** GitHub's largest page: the most commits of a PR that are read. */
const PAGE_SIZE = 100;

function failure({ error, stderr }) {
  return error?.message ?? (stderr.trim().split("\n")[0] || "git gave no reason");
}

/** Git's trimmed output in `cwd`, whether it succeeded, and its reason when not. */
export function runGit(cwd, args) {
  const run = spawnSync("git", ["-C", cwd, ...args], { encoding: "utf8" });
  return { ok: run.status === 0, out: (run.stdout ?? "").trim(), reason: failure(run) };
}

/** Git's output, or an error with git's reason. */
function git(cwd, args) {
  const { ok, out, reason } = runGit(cwd, args);
  if (!ok) throw new Error(reason);
  return out;
}

/** Every worktree of the repository of `main`, as `git worktree list --porcelain` describes them. */
export function listWorktrees(main) {
  return git(main, ["worktree", "list", "--porcelain"])
    .split("\n\n")
    .map((block) => {
      const fields = Object.fromEntries(block.split("\n").map((line) => line.split(/ (.*)/s, 2)));
      return {
        path: fields.worktree,
        branch: fields.branch?.replace("refs/heads/", ""),
        head: fields.HEAD,
        locked: "locked" in fields,
      };
    });
}

/** Whether a process with `pid` exists; one owned by another user still counts. */
function isAlive(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return error.code === "EPERM";
  }
}

/** The text of the worktree's lock file, or undefined when no session ever wrote one. */
function lockText(path) {
  try {
    return readFileSync(join(git(path, ["rev-parse", "--absolute-git-dir"]), "claude-sessions.json"), "utf8");
  } catch (error) {
    if (error.code === "ENOENT") return undefined;
    throw error;
  }
}

/**
 * What is in the worktree's folder: uncommitted files and live sessions, or why that cannot be read.
 * `strictLock` counts a lock file that is not JSON as unreadable, not as holding no session.
 */
export function inspect(path, { strictLock = false } = {}) {
  try {
    // a user's status.showUntrackedFiles=no must not hide files that a removal would delete and that
    // make a session unfinished
    const dirty = git(path, ["status", "--porcelain", "--untracked-files=normal"]) !== "";
    const lock = lockText(path);
    // the hooks rewrite a broken lock as empty, but until then it may hide a live session
    if (strictLock && lock !== undefined) JSON.parse(lock);
    return { dirty, liveSessions: liveSessions(lock, isAlive) };
  } catch (error) {
    return { dirty: false, liveSessions: [], unreadable: error.message };
  }
}

/** A failed gh call: its reason ends the lookup. */
class GhError extends Error {}

/** GitHub's answer for `path`; throws a GhError with gh's reason. */
function api(main, path) {
  const { value, failed } = gh(["api", `repos/{owner}/{repo}/${path}`], main);
  if (failed !== undefined) throw new GhError(failed);
  return value;
}

/** What `read` returns, or the evidence that GitHub could not be asked. */
function asked(read) {
  try {
    return read();
  } catch (error) {
    if (!(error instanceof GhError)) throw error;
    return { by: "github-failed", reason: error.message };
  }
}

/** Whether the commit `head` is on the last fetched origin/main. */
export function isOnMain(main, head) {
  return runGit(main, ["merge-base", "--is-ancestor", head, "origin/main"]).ok;
}

/** The PRs that hold the commit `sha`, or why GitHub could not be asked. */
export function commitPulls(main, sha) {
  return asked(() => ({ by: "pulls", pulls: api(main, `commits/${sha}/pulls`) }));
}

/** The merged PRs from `branch`, each with the commits GitHub holds for it. */
function mergedPulls(main, branch) {
  // REST, not `gh pr list`; it also finds a PR whose head branch was deleted after the merge
  const found = api(main, `pulls?head={owner}:${encodeURIComponent(branch)}&state=all&per_page=${PAGE_SIZE}`);
  return found
    .filter((pull) => pull.merged_at !== null)
    .map(({ number }) => {
      const commits = api(main, `pulls/${number}/commits?per_page=${PAGE_SIZE}`).map(({ sha }) => sha);
      // a full page may or may not be the last one: with one commit per page, page 101 is the 101st commit
      const truncated =
        commits.length === PAGE_SIZE &&
        api(main, `pulls/${number}/commits?per_page=1&page=${PAGE_SIZE + 1}`).length > 0;
      return { number, commits, truncated };
    });
}

/** What git and GitHub say about whether the worktree's work was merged. */
export function mergeEvidence(main, { branch, head }) {
  if (isOnMain(main, head)) return { by: "main" };
  return asked(() => {
    if (branch === undefined) {
      const pulls = api(main, `commits/${head}/pulls`);
      return { by: "head", pull: pulls.find((pull) => pull.merged_at !== null && pull.head.sha === head)?.number };
    }
    const pulls = mergedPulls(main, branch);
    if (pulls.length === 0) return { by: "branch", commits: [], pulls };
    const listed = runGit(main, ["rev-list", `origin/main..${head}`]);
    if (!listed.ok) return { by: "git-failed", reason: listed.reason };
    return { by: "branch", commits: listed.out.split("\n"), pulls };
  });
}

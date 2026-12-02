// The files a branch changed after its code review (#280, #345), read from git by guard-git and by the
// merge-ready CI job. A commit git cannot find is a problem, since the review then cannot be checked.
import { spawnSync } from "node:child_process";

// a fetch over a slow line needs more than the 5 s `gh` gets
const GIT_TIMEOUT_MS = 20_000;

function git(cwd, ...args) {
  return spawnSync("git", args, { cwd, encoding: "utf8", timeout: GIT_TIMEOUT_MS });
}

/** Fetches `branch` from origin: a stale origin/main would count what the PR merged from it on the server. */
export function fetchBranch(branch, cwd) {
  git(cwd, "fetch", "-q", "origin", branch);
}

/** Whether `sha` names a commit here, after a fetch of it when it did not. */
function hasCommit(sha, cwd) {
  const here = () => git(cwd, "cat-file", "-e", `${sha}^{commit}`).status === 0;
  if (here()) return true;
  git(cwd, "fetch", "-q", "origin", sha);
  return here();
}

/**
 * The files the branch's own commits changed after `reviewed` up to `head`, or `{ problem }`, with
 * `gitFailed` when the fault is not the body's. A merge of `base` brings other PRs' commits, which the
 * branch's review never covered, so they do not count.
 */
export function changedAfterReview({ reviewed, head, base, cwd }) {
  // the head first: its fetch brings the reviewed commit, which an abbreviated sha cannot fetch
  if (!hasCommit(head, cwd)) {
    return { problem: `the PR's head ${head} was not found here, even after a fetch`, gitFailed: true };
  }
  if (!hasCommit(reviewed, cwd)) {
    return {
      problem: `the reviewed commit ${reviewed} was not found here, even after a fetch: run the code-review skill again and update the \`Code review:\` line`,
      gitFailed: false,
    };
  }
  const own = [head, `^${reviewed}`, `^${base}`];
  const log = git(cwd, "log", "--no-merges", "--no-renames", "--format=", "--name-only", "-z", ...own, "--");
  if (log.status !== 0) {
    return { problem: `git could not list the commits after the review: ${log.stderr.trim()}`, gitFailed: true };
  }
  return { files: log.stdout.split("\0").filter((file) => file !== "") };
}

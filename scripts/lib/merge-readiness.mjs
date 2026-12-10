// Whether a PR may merge (#280, #345), for guard-git and the merge-ready CI job alike: mergeProblems on
// the files the branch changed after its code review, read from git. A commit git cannot find is a
// problem, since the review then cannot be checked.
import { spawnSync } from "node:child_process";
import { mergeProblems, reviewedCommit } from "./pr-merge-check.mjs";

// a fetch over a slow line needs more than the 5 s `gh` gets
const GIT_TIMEOUT_MS = 20_000;

function git(cwd, ...args) {
  return spawnSync("git", args, { cwd, encoding: "utf8", timeout: GIT_TIMEOUT_MS });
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
function changedAfter(reviewed, { head, base, cwd }) {
  // the head first: its fetch brings the reviewed commit, which an abbreviated sha cannot fetch
  if (!hasCommit(head, cwd)) {
    return { problem: `the PR's head ${head} was not found here, even after a fetch`, gitFailed: true };
  }
  if (!hasCommit(reviewed, cwd)) {
    return {
      problem: `the reviewed commit ${reviewed} was not found here, even after a fetch: run the code-review skill again and update the \`Code review:\` line`,
    };
  }
  const own = [head, `^${reviewed}`, `^${base}`];
  const log = git(cwd, "log", "--no-merges", "--no-renames", "--format=", "--name-only", "-z", ...own, "--");
  if (log.status !== 0) {
    return { problem: `git could not list the commits after the review: ${log.stderr.trim()}`, gitFailed: true };
  }
  return { files: log.stdout.split("\0").filter((file) => file !== "") };
}

/**
 * Every file the PR changes against `base`, a rename as its old and its new name, or undefined when git
 * cannot tell: the merge policy (ADR-0048) then stays out and every Deviation needs Artem's word.
 */
function prFilesOf({ head, base, cwd }) {
  const diff = git(cwd, "diff", "--name-only", "--no-renames", "-z", `${base}...${head}`, "--");
  return diff.status === 0 ? diff.stdout.split("\0").filter((file) => file !== "") : undefined;
}

/**
 * Why the PR with `body` and `head` must not merge into `base` yet, empty when it may, whether git
 * failed rather than the PR, and the `prFiles` the merge policy read. `refresh` names a branch of origin to
 * fetch first, when `base` is its remote-tracking ref: a stale one would count what the PR merged from it
 * on the server.
 */
export function mergeReadiness({ body, head, base, cwd, refresh }) {
  const reviewed = reviewedCommit(body);
  if (reviewed === undefined) return { problems: mergeProblems(body, []), gitFailed: false };
  if (refresh !== undefined) git(cwd, "fetch", "-q", "origin", refresh);
  const { files = [], problem, gitFailed = false } = changedAfter(reviewed, { head, base, cwd });
  const prFiles = problem === undefined ? prFilesOf({ head, base, cwd }) : undefined;
  const problems = mergeProblems(body, files, prFiles);
  return { problems: problem === undefined ? problems : [problem, ...problems], gitFailed, prFiles };
}

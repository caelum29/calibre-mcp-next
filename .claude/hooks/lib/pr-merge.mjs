// Decides whether a command may merge its PR (#280): reads the PR's body and head through `gh`, and the
// files the branch changed after its code review through git. A failed `gh` lookup lets the merge
// through with a note; a commit git cannot find blocks it, since the review cannot be checked.
import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { resolve } from "node:path";
import { mergeProblems, reviewedCommit } from "../../../scripts/lib/pr-merge-check.mjs";
import { gh, repoArgs } from "../../../scripts/lib/gh-json.mjs";
import { mergedPrs } from "./merge-target.mjs";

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
 * The files the branch's own commits changed after `reviewed` up to `head`, or `{ problem }`. A merge of
 * origin/main brings other PRs' commits, which the branch's review never covered, so they do not count.
 */
function changedAfter(reviewed, head, cwd) {
  // a stale origin/main would count what the branch merged from it on the server
  git(cwd, "fetch", "-q", "origin", "main");
  // the head first: its fetch brings the reviewed commit, which an abbreviated sha cannot fetch
  if (!hasCommit(head, cwd)) return { problem: `the PR's head ${head} was not found here, even after a fetch` };
  if (!hasCommit(reviewed, cwd)) {
    return {
      problem: `the reviewed commit ${reviewed} was not found here, even after a fetch: run the code-review skill again and update the \`Code review:\` line`,
    };
  }
  const own = [head, `^${reviewed}`, "^refs/remotes/origin/main"];
  const log = git(cwd, "log", "--no-merges", "--no-renames", "--format=", "--name-only", "-z", ...own, "--");
  if (log.status !== 0) return { problem: `git could not list the commits after the review: ${log.stderr.trim()}` };
  return { files: log.stdout.split("\0").filter((file) => file !== "") };
}

/** Why the looked-up `pr` must not merge yet. */
function problemsOf(pr, cwd) {
  const reviewed = reviewedCommit(pr.body);
  const changed = reviewed === undefined ? { files: [] } : changedAfter(reviewed, pr.headRefOid, cwd);
  const problems = mergeProblems(pr.body, changed.files ?? []);
  return changed.problem === undefined ? problems : [changed.problem, ...problems];
}

/** Where the shell is after `cd` through `dirs`: one that does not exist leaves it where it was. */
function directoryAfter(cwd, dirs) {
  let at = cwd;
  for (const dir of dirs) if (existsSync(resolve(at, dir))) at = resolve(at, dir);
  return at;
}

/** The verdict on one PR of mergedPrs. */
function verdictOn({ selector, repo, unknown }, cwd) {
  if (unknown !== undefined) {
    return { refusal: `the PR to merge uses ${unknown}, which the hook cannot expand: name the PR by its number` };
  }
  const named = selector === undefined ? [] : [selector];
  const pr = gh(["pr", "view", ...named, "--json", "number,body,headRefOid", ...repoArgs(repo)], cwd);
  if ("failed" in pr) {
    return {
      note: `the PR's code review and Deviations were not checked before this merge, which goes through: ${pr.failed}`,
    };
  }
  const problems = problemsOf(pr.value, cwd);
  if (problems.length === 0) return {};
  return { refusal: `PR #${pr.value.number} must not merge yet:\n${problems.join("\n")}` };
}

/**
 * What guard-git answers to the merges in `command`: `{ refusal }` when a PR must not merge yet,
 * `{ note }` when a failed lookup left one unchecked, else `{}`.
 */
export function mergeVerdict(command, { cwd, env }) {
  const verdicts = mergedPrs(command, env).map((target) => verdictOn(target, directoryAfter(cwd, target.dirs)));
  return verdicts.find(({ refusal }) => refusal !== undefined) ?? verdicts.find(({ note }) => note !== undefined) ?? {};
}

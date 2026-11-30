// Looks up through `gh` whether a push or a `gh pr edit` acts on a PR that is already merged or
// closed (#264). Retro 14: a push seven minutes after the merge recreated the auto-deleted branch. A
// failed or slow lookup lets the command through with a note: the hook must not block offline work.
import { spawnSync } from "node:child_process";
import { resolve } from "node:path";
import { CURRENT_BRANCH, editedPrs, pushedBranches } from "./pr-target.mjs";

const FIELDS = "number,state,mergedAt,closedAt";
const TIMEOUT_MS = 5000;
const NEW_PR = "Start a new branch from origin/main and open a new PR.";

/** The parsed JSON `gh` prints for `args` in `cwd`, or `{ failed }` with the reason. */
function gh(args, cwd) {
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

/** The current branch in `cwd`, or undefined on a detached HEAD or outside git. */
function currentBranch(cwd) {
  const head = spawnSync("git", ["symbolic-ref", "--short", "-q", "HEAD"], { cwd, encoding: "utf8" });
  return head.status === 0 ? head.stdout.trim() : undefined;
}

/** `gh` arguments that name `repo`, when a command names one. */
const repoArgs = (repo) => (repo === undefined ? [] : ["--repo", repo]);

/** The PR a branch's push or edit acts on: an open one first, else the newest; undefined with none. */
function branchPr(branch, { cwd, repo }) {
  const list = ["pr", "list", "--head", branch, "--state", "all", "--json", FIELDS, "--limit", "20"];
  const found = gh([...list, ...repoArgs(repo)], cwd);
  if ("failed" in found) return found;
  const open = found.value.find((pr) => pr.state === "OPEN");
  const [newest] = found.value.toSorted((a, b) => b.number - a.number);
  return { value: open ?? newest };
}

/** How a merged or closed PR is named in a refusal, or undefined for an open PR or none. */
function finished(pr) {
  if (pr?.state === "MERGED") return `PR #${pr.number} merged at ${pr.mergedAt}`;
  if (pr?.state === "CLOSED") return `PR #${pr.number} closed`;
  return undefined;
}

/** Notes on stderr why the PR state was not checked. */
function notChecked(reason) {
  process.stderr.write(`guard-git: the PR state was not checked, the command goes through: ${reason}\n`);
}

const pushRefusal = (name) => `${name}: this push recreates its deleted branch. ${NEW_PR}`;
const editRefusal = (name) => `${name}: gh pr edit changes a PR that is already done. ${NEW_PR}`;

/** The lookup of a branch's PR; undefined for the current branch of a detached HEAD. */
function branchLookup(branch, where) {
  const name = branch === CURRENT_BRANCH ? currentBranch(where.cwd) : branch;
  return name === undefined ? undefined : () => branchPr(name, where);
}

/** The lookup of PR `number`. */
function numberLookup(number, { cwd, repo }) {
  return () => gh(["pr", "view", String(number), "--json", FIELDS, ...repoArgs(repo)], cwd);
}

/** The lookups the command needs: how to find each PR, and the refusal a finished one earns. */
function lookups(code, cwd) {
  const pushes = pushedBranches(code).map(({ branch, dir }) => ({
    find: branchLookup(branch, { cwd: resolve(cwd, dir ?? ".") }),
    refusal: pushRefusal,
  }));
  const edits = editedPrs(code).map((target) => ({
    find:
      "number" in target
        ? numberLookup(target.number, { cwd, repo: target.repo })
        : branchLookup(target.branch, { cwd, repo: target.repo }),
    refusal: editRefusal,
  }));
  return [...pushes, ...edits].filter((lookup) => lookup.find !== undefined);
}

/**
 * Why `code` must not run: it pushes to a branch, or edits a PR, whose PR is merged or closed with
 * none open. Undefined when it may run; a failed lookup lets it run with a note on stderr.
 */
export function finishedPrRefusal(code, cwd) {
  for (const lookup of lookups(code, cwd)) {
    const pr = lookup.find();
    if ("failed" in pr) {
      notChecked(pr.failed);
      continue;
    }
    const name = finished(pr.value);
    if (name !== undefined) return lookup.refusal(name);
  }
  return undefined;
}

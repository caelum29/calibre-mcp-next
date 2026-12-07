// Decides whether a command may merge its PR (#280): reads the PR's body and head through `gh`, and asks
// the check the merge-ready CI job runs too (#345). A failed `gh` lookup lets the merge through with a
// note; a merge it checked and allows leaves a line that shows the hook ran.
import { existsSync } from "node:fs";
import { resolve } from "node:path";
import { gh, repoArgs } from "../../../scripts/lib/gh-json.mjs";
import { mergeReadiness } from "../../../scripts/lib/merge-readiness.mjs";
import { mergeRecord } from "../../../scripts/lib/pr-merge-check.mjs";
import { mergedPrs } from "./merge-target.mjs";

/** Where the shell is after `cd` through `dirs`: one that does not exist leaves it where it was. */
export function directoryAfter(cwd, dirs) {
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
  const { number, body, headRefOid: head } = pr.value;
  const { problems } = mergeReadiness({ body, head, base: "refs/remotes/origin/main", cwd, refresh: "main" });
  if (problems.length === 0) return { note: `PR #${number} checked: ${mergeRecord(body)}` };
  return { refusal: `PR #${number} must not merge yet:\n${problems.join("\n")}` };
}

/**
 * What guard-git answers to the merges in `command`: `{ refusal }` when a PR must not merge yet, else
 * `{ note }` with a line per merge, checked or left unchecked by a failed lookup; `{}` without a merge.
 */
export function mergeVerdict(command, { cwd, env }) {
  const verdicts = mergedPrs(command, env).map((target) => verdictOn(target, directoryAfter(cwd, target.dirs)));
  const refused = verdicts.find(({ refusal }) => refusal !== undefined);
  if (refused !== undefined || verdicts.length === 0) return refused ?? {};
  return { note: verdicts.map(({ note }) => note).join("\n") };
}

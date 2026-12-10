// The merge-gate workflow's step (ADR-0048): reads the PR and its file list through the API, never its code,
// and lets GitHub auto-merge it or parks it. It runs from `main`, since the workflow is on pull_request_target.
// Env: GH_TOKEN, REPO (owner/name), PR_NUMBER. Exit 0 when it ran, 2 on a usage or API failure.
import { spawnSync } from "node:child_process";
import { applyDecision, gateDecision } from "./lib/merge-gate.mjs";

/** Runs `gh` with `args`; a failure is a value, which the caller reads. */
function run(args) {
  const done = spawnSync("gh", args, { encoding: "utf8", timeout: 60_000 });
  return { status: done.status ?? 1, stdout: done.stdout ?? "", stderr: done.stderr ?? "" };
}

function fail(text) {
  process.stderr.write(`merge-gate: ${text}\n`);
  process.exitCode = 2;
}

const { REPO, PR_NUMBER } = process.env;
if (REPO === undefined || PR_NUMBER === undefined) {
  fail("usage: REPO=<owner/name> PR_NUMBER=<n> GH_TOKEN=<token> node scripts/merge-gate.mjs");
} else {
  const view = run(["api", `repos/${REPO}/pulls/${PR_NUMBER}`]);
  // a rename lists its old name too, so moving a file out of a hard path is seen
  const listing = run([
    "api",
    "--paginate",
    `repos/${REPO}/pulls/${PR_NUMBER}/files`,
    "--jq",
    ".[] | .filename, (.previous_filename // empty)",
  ]);
  if (view.status !== 0 || listing.status !== 0) {
    fail(`the API did not answer: ${(view.stderr || listing.stderr).trim().split("\n")[0]}`);
  } else {
    const data = JSON.parse(view.stdout);
    const pr = {
      draft: data.draft,
      base: data.base.ref,
      author: data.user.login,
      fork: data.head.repo === null || data.head.repo.full_name !== data.base.repo.full_name,
      body: data.body,
    };
    const files = listing.stdout.split("\n").filter((file) => file !== "");
    const decision = gateDecision({ pr, files });
    applyDecision({ repo: REPO, number: Number(PR_NUMBER), decision, run });
    process.stdout.write(`merge-gate: ${decision.label}\n`);
  }
}

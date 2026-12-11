// The merge-gate workflow's step (ADR-0048): reads the PR and its file list through the API, never its code,
// and lets GitHub auto-merge it or parks it. It runs from `main`, since the workflow is on pull_request_target.
// A PR it cannot read is parked and has auto-merge turned off. Env: GH_TOKEN, REPO (owner/name), PR_NUMBER.
// Exit 0 when the decision was carried out, 1 when a `gh` call of it failed, 2 on a usage or API failure.
import { spawnSync } from "node:child_process";
import { applyDecision, failedDecision, gateDecision, prFromApi } from "./lib/merge-gate.mjs";

/** Runs `gh` with `args`; a failure is a value, which the caller reads. */
function run(args) {
  const done = spawnSync("gh", args, { encoding: "utf8", timeout: 60_000 });
  return { status: done.status ?? 1, stdout: done.stdout ?? "", stderr: done.stderr ?? "" };
}

function parsed(text) {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

/** The decision for the PR, or `{ reason }` when the API did not give what the gate needs. */
function decide(repo, number) {
  const view = run(["api", `repos/${repo}/pulls/${number}`]);
  // a rename lists its old name too, so moving a file out of a hard path is seen
  const listing = run([
    "api",
    "--paginate",
    `repos/${repo}/pulls/${number}/files`,
    "--jq",
    ".[] | .filename, (.previous_filename // empty)",
  ]);
  const data = view.status === 0 ? parsed(view.stdout) : undefined;
  if (listing.status !== 0 || data === undefined) {
    return { reason: (view.stderr || listing.stderr).trim().split("\n")[0] || "the API's answer was not JSON" };
  }
  const files = listing.stdout.split("\n").filter((file) => file !== "");
  return { decision: gateDecision({ pr: prFromApi(data), files }) };
}

const { REPO, PR_NUMBER } = process.env;
if (REPO === undefined || PR_NUMBER === undefined) {
  process.stderr.write("usage: REPO=<owner/name> PR_NUMBER=<n> GH_TOKEN=<token> node scripts/merge-gate.mjs\n");
  process.exitCode = 2;
} else {
  const number = Number(PR_NUMBER);
  const { decision, reason } = decide(REPO, number);
  const final = decision ?? failedDecision(reason);
  const failures = applyDecision({ repo: REPO, number, decision: final, run });
  process.stdout.write(`merge-gate: ${final.label}\n`);
  for (const failure of failures) process.stderr.write(`merge-gate: ${failure}\n`);
  if (decision === undefined) process.exitCode = 2;
  else if (failures.length > 0) process.exitCode = 1;
}

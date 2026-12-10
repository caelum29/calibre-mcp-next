// The `merge-ready` CI job's step (#345): guard-git's merge check on every PR, so a merge that never ran
// the hook, from the GitHub button or a cloud thread, is held too. It reads the PR from BODY, BASE and
// AUTHOR and git from the checked-out head. Exit 0: may merge; 1: not yet; 2: a usage or git failure.
import { mergeReadiness } from "./lib/merge-readiness.mjs";
import { mergeRecord } from "./lib/pr-merge-check.mjs";

const USAGE =
  "usage: BODY=<PR body> BASE=<ref> [AUTHOR=<login>] node scripts/merge-ready.mjs, in a checkout of the PR's head";
// a version bump has no ticket, code review or Deviations; its CI run is the check
const DEPENDABOT = "dependabot[bot]";

/** The exit code and the line or lines that say why. */
function verdict({ BODY, BASE, AUTHOR }) {
  if (BODY === undefined || BASE === undefined) return { code: 2, text: USAGE };
  if (AUTHOR === DEPENDABOT) {
    return { code: 0, text: "ok: a dependabot PR, which needs no code review or Deviations" };
  }
  const { problems, gitFailed, prFiles } = mergeReadiness({ body: BODY, head: "HEAD", base: BASE, cwd: process.cwd() });
  if (gitFailed) return { code: 2, text: `merge-ready: ${problems.join("\n")}` };
  if (problems.length === 0) return { code: 0, text: `ok: ${mergeRecord(BODY, prFiles)}` };
  return { code: 1, text: `This PR must not merge yet:\n${problems.join("\n")}` };
}

const { code, text } = verdict(process.env);
(code === 0 ? process.stdout : process.stderr).write(`${text}\n`);
process.exitCode = code;

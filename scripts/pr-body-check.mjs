// The PR title check's body step: fails a PR body whose closing keyword closes an issue the body says
// it does not close (#213), or that closes an issue without saying what it left undone (#228) or what it
// did with each old path the issue lists (#314). It checks BODY or one file, never nothing: `ok` for an
// absent body let a bad one through (#279).
import { readFileSync } from "node:fs";
import { checkClosedOldCode } from "./lib/old-code-lookup.mjs";
import { checkPrBody } from "./lib/pr-body-check.mjs";

const USAGE = "pass the body as BODY=… or as a file path";

/** The body to check: BODY (CI sets it, empty for a PR with no body) or the one file argument. */
function body() {
  const files = process.argv.slice(2);
  // a PR body is untrusted text, so CI passes it in an environment variable, never a workflow expression
  const fromEnv = process.env.BODY;
  if (fromEnv !== undefined && files.length > 0) return { error: `${USAGE}, not both` };
  if (fromEnv !== undefined) return { text: fromEnv };
  if (files.length !== 1) return { error: files.length === 0 ? USAGE : `${USAGE}: one file` };
  try {
    return { text: readFileSync(files[0], "utf8") };
  } catch (error) {
    return { error: `cannot read the body file: ${error.message}` };
  }
}

/**
 * The Old code problems of `text`. An issue `gh` cannot read is one in CI, where a re-run fixes a flake;
 * locally it is a note on stderr, since offline work must not block.
 */
function oldCodeProblems(text) {
  const verdict = checkClosedOldCode(text);
  if (!("failed" in verdict)) return verdict.problems;
  if (process.env.GITHUB_ACTIONS === "true") {
    return [`the Old code check ${verdict.failed}. Re-run the job if GitHub was unreachable.`];
  }
  process.stderr.write(`pr-body-check: the Old code check was skipped: ${verdict.failed}\n`);
  return [];
}

/** Every problem of the body `text`. */
function problemsOf(text) {
  const result = checkPrBody(text);
  return [...(result.ok ? [] : result.problems), ...oldCodeProblems(text)];
}

const given = body();
const problems = "text" in given ? problemsOf(given.text) : undefined;
if (problems === undefined) {
  process.stderr.write(`pr-body-check: ${given.error}\n`);
  process.exitCode = 2;
} else if (problems.length === 0) {
  process.stdout.write("ok: the PR body closes only what it says it closes, and lists what it left undone\n");
} else {
  process.stderr.write(`PR body check failed:\n${problems.join("\n")}\n`);
  process.exitCode = 1;
}

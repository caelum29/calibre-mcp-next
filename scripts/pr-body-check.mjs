// The PR title check's body step: fails a PR body whose closing keyword closes an issue the body says
// it does not close (#213), or that closes an issue without saying what it left undone (#228). It
// checks BODY or one file, never nothing: `ok` for an absent body let a bad one through (#279).
import { readFileSync } from "node:fs";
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

const given = body();
const result = "text" in given ? checkPrBody(given.text) : undefined;
if (result === undefined) {
  process.stderr.write(`pr-body-check: ${given.error}\n`);
  process.exitCode = 2;
} else if (result.ok) {
  process.stdout.write("ok: the PR body closes only what it says it closes, and lists what it left undone\n");
} else {
  process.stderr.write(`PR body check failed:\n${result.problems.join("\n")}\n`);
  process.exitCode = 1;
}

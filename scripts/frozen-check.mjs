// `pnpm frozen:check`: fails when a later commit on the branch changed or removed a line a RED commit
// added to a test, unless the PR body has a Frozen-test exception naming the file (ADR-0014, #100). It also
// fails a changed Baseline file of the eval without a "## Baseline re-freeze" section (ADR-0057).
// Reads only git, so it runs locally before a PR as it runs in the PR job; only a body with an approval by
// delegation makes it ask `gh` for the labels of the issues that body closes (ADR-0068).
import { readFileSync } from "node:fs";
import { parseArgs } from "node:util";
import { frozenCheck, holdsDelegatedApproval } from "./lib/frozen-check.mjs";
import { closedIssues } from "./lib/old-code-lookup.mjs";

const USAGE = "usage: pnpm frozen:check [--base <ref>] [--pr-body <file>]";
const HELP = `${USAGE}
  --base      compare the branch with this ref (default: origin/main)
  --pr-body   a file holding the PR body, read for its "## Frozen-test exception" and
              "## Baseline re-freeze" sections`;

/** A mistake in the command line or its inputs: printed without a stack, exit code 2. */
class UsageError extends Error {}

function readBody(file) {
  try {
    return readFileSync(file, "utf8");
  } catch (error) {
    throw new UsageError(`frozen-check: cannot read the PR body from ${file}: ${error.message}`);
  }
}

function main(argv) {
  let values;
  try {
    ({ values } = parseArgs({ args: argv, options: { base: { type: "string" }, "pr-body": { type: "string" } } }));
  } catch {
    throw new UsageError(HELP);
  }
  const body = values["pr-body"] === undefined ? undefined : readBody(values["pr-body"]);
  const cwd = process.cwd();
  const closed = body !== undefined && holdsDelegatedApproval(body) ? closedIssues(body, cwd) : undefined;
  const { code, report } = frozenCheck({ cwd, base: values.base ?? "origin/main", body, closed });
  // a failed git command is not a check result: it goes to stderr, like a usage error
  (code === 2 ? process.stderr : process.stdout).write(`${report}\n`);
  return code;
}

try {
  process.exitCode = main(process.argv.slice(2));
} catch (error) {
  if (!(error instanceof UsageError)) throw error;
  process.stderr.write(`${error.message}\n`);
  process.exitCode = 2;
}

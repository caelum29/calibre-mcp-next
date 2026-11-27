// `pnpm frozen:check`: fails when a later commit on the branch changed or removed a line a RED commit
// added to a test, unless the PR body has a Frozen-test exception naming the file (ADR-0014, #100).
// Reads only git, so it runs locally before a PR as it runs in the PR job.
import { readFileSync } from "node:fs";
import { parseArgs } from "node:util";
import { frozenCheck } from "./lib/frozen-check.mjs";

const USAGE = "usage: pnpm frozen:check [--base <ref>] [--pr-body <file>]";
const HELP = `${USAGE}
  --base      compare the branch with this ref (default: origin/main)
  --pr-body   a file holding the PR body, read for its "## Frozen-test exception" section`;

function main(argv) {
  let values;
  try {
    ({ values } = parseArgs({ args: argv, options: { base: { type: "string" }, "pr-body": { type: "string" } } }));
  } catch {
    process.stderr.write(`${HELP}\n`);
    return 2;
  }
  const body = values["pr-body"] === undefined ? undefined : readFileSync(values["pr-body"], "utf8");
  const { code, report } = frozenCheck({ cwd: process.cwd(), base: values.base ?? "origin/main", body });
  process.stdout.write(`${report}\n`);
  return code;
}

try {
  process.exitCode = main(process.argv.slice(2));
} catch (error) {
  process.stderr.write(`frozen-check: ${error instanceof Error ? error.message : String(error)}\n`);
  process.exitCode = 2;
}

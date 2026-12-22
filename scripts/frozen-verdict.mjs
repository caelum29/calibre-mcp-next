// `pnpm frozen:verdict`: run with a RED test line change staged, it says whether the change may wait for
// Artem's approval until merge (exit 0) or the session stops for it before the commit (exit 1), #724.
import { parseArgs } from "node:util";
import { frozenVerdict } from "./lib/frozen-verdict.mjs";

const HELP = `usage: pnpm frozen:verdict [--base <ref>]
  --base  the branch's RED commits are those since this ref (default: origin/main)`;

function main(argv) {
  let values;
  try {
    ({ values } = parseArgs({ args: argv, options: { base: { type: "string" } } }));
  } catch {
    process.stderr.write(`${HELP}\n`);
    return 2;
  }
  const { code, report } = frozenVerdict({ cwd: process.cwd(), base: values.base ?? "origin/main" });
  // a failed git command is not a verdict: it goes to stderr, like a usage error
  (code === 2 ? process.stderr : process.stdout).write(`${report}\n`);
  return code;
}

process.exitCode = main(process.argv.slice(2));

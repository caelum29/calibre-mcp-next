// The PR title check's body step (#213): fails a PR body whose closing keyword closes an issue the
// body says it does not close. The body arrives in the BODY environment variable, never through a
// workflow expression inside the script, as a PR body is untrusted text.
import { checkPrBody } from "./lib/pr-body-check.mjs";

const result = checkPrBody(process.env.BODY);
if (result.ok) {
  process.stdout.write("ok: no closing keyword closes an issue the PR body says it leaves open\n");
} else {
  process.stderr.write(`PR body closes an issue it says it does not close:\n${result.problems.join("\n")}\n`);
  process.exitCode = 1;
}

// The PR title check's body step: fails a PR body whose closing keyword closes an issue the body says
// it does not close (#213), or that closes an issue without saying what it left undone (#228). The
// body arrives in the BODY environment variable, never through a workflow expression inside the
// script, as a PR body is untrusted text.
import { checkPrBody } from "./lib/pr-body-check.mjs";

const result = checkPrBody(process.env.BODY);
if (result.ok) {
  process.stdout.write("ok: the PR body closes only what it says it closes, and lists what it left undone\n");
} else {
  process.stderr.write(`PR body check failed:\n${result.problems.join("\n")}\n`);
  process.exitCode = 1;
}

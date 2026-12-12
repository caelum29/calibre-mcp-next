// The live Deviation shadow's decisions (#598): which PR bodies the CI job labels, which rubric it may run,
// where the encrypted labels go, and when a failed call means the subscription token needs renewing.

/** The git blob of the classifier rubric frozen at 963034e0. */
export const PINNED_RUBRIC_BLOB = "5932f6e2f92262d03d38521fd2c1d59b16149677";

/** Why the job does not label `body`, or undefined when it does; a parity re-run labels a decided body too. */
export function skipReason(_body, _options) {
  throw new Error("not implemented: skipReason");
}

/** Why the rubric with git blob `blob` may not run, or undefined when it is the frozen one. */
export function rubricProblem(_blob) {
  throw new Error("not implemented: rubricProblem");
}

/** The workflow artifact's name for the labels of one PR head. */
export function artifactName(_run) {
  throw new Error("not implemented: artifactName");
}

/** Why `value` cannot be the age recipient, or undefined when it can; the value itself is never echoed. */
export function recipientProblem(_value) {
  throw new Error("not implemented: recipientProblem");
}

/** Whether the `claude -p --output-format json` output `stdout` failed on authentication. */
export function authFailed(_stdout) {
  throw new Error("not implemented: authFailed");
}

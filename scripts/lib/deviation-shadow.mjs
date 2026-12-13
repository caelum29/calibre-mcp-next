// The live Deviation shadow's decisions (#598): which PR bodies the CI job labels, which rubric it may run,
// where the encrypted labels go, and when a failed call means the subscription token needs renewing.
import { parseDecisions } from "./deviation-backtest/body.mjs";
import { runOf } from "./deviation-backtest/claude-output.mjs";

/** The git blob of the classifier rubric frozen at 963034e0. */
export const PINNED_RUBRIC_BLOB = "5932f6e2f92262d03d38521fd2c1d59b16149677";
/** The commit Artem froze the classifier rubric at. */
export const PINNED_RUBRIC_COMMIT = "963034e0";
const RECIPIENT_VARIABLE = "DEVIATION_SHADOW_AGE_RECIPIENT";
// an X25519 (`age1…`) or post-quantum (`age1pq1…`) recipient: lowercase Bech32, one line
const AGE_RECIPIENT = /^age1[0-9a-z]+$/;

/** Why the job does not label `body`, or undefined when it does; a parity re-run labels a decided body too. */
export function skipReason(body, { parity }) {
  const items = parseDecisions(body);
  if (items.length === 0) return "no-items";
  // the labels freeze on the head before Artem's first Deviation decision, so a later edit cannot relabel it;
  // a Frozen-test approval freezes nothing: guard-git wants it before the PR opens (Artem's decision 5b on the shadow job's PR, #601)
  const decided = items.some(({ section, decision }) => section === "deviation" && decision !== undefined);
  if (!parity && decided) return "decided";
  return undefined;
}

/** Why the rubric with git blob `blob` may not run, or undefined when it is the frozen one. */
export function rubricProblem(blob) {
  if (blob === PINNED_RUBRIC_BLOB) return undefined;
  return (
    `the classifier rubric is blob ${blob}, not the frozen ${PINNED_RUBRIC_BLOB} ` +
    `(${PINNED_RUBRIC_COMMIT}): no label is written`
  );
}

/** The workflow artifact's name for the labels of one PR head. */
export function artifactName({ pr, headSha, parity }) {
  return `${parity ? "parity-" : ""}deviation-shadow-${pr}-${headSha}`;
}

/** Why `value` cannot be the age recipient, or undefined when it can; the value itself is never echoed. */
export function recipientProblem(value) {
  // a repository variable may end in one newline; nothing else is trimmed (#598 addendum)
  const recipient = value?.replace(/\n$/, "") ?? "";
  if (recipient === "") {
    return `the repository variable ${RECIPIENT_VARIABLE} is not set: no label is written unencrypted`;
  }
  if (AGE_RECIPIENT.test(recipient)) return undefined;
  return `the repository variable ${RECIPIENT_VARIABLE} is not an age recipient (age1…): no label is written`;
}

/** Whether the `claude -p` JSON output `stdout`, an array of events or one result, failed on authentication. */
export function authFailed(stdout) {
  const result = runOf(stdout)?.result;
  return result?.api_error_status === 401 || result?.api_error_type === "authentication_error";
}

/** The problem class of an answer that came back but did not parse; the parser's own words may name an item. */
export const NOT_VERDICTS_PROBLEM = "the answer did not parse as verdicts";

/** The annotation when no model labelled: each failed model with its distinct problem classes, never an answer. */
export function noLabelProblem(failures) {
  const models = failures.map(({ model, problems }) => `${model}: ${[...new Set(problems)].join(", ")}`);
  return `no model labelled, so no label is written; ${models.join("; ")}`;
}

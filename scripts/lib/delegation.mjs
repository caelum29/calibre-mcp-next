// The lines with which a session and a reviewer that agree decide for Artem, and when they count (ADR-0068,
// #1010): only in a PR whose every closed issue has the label `delegated`. Pure: the labels arrive as input.

/** The label of a ticket whose Deviations may be decided by delegation; only Artem decides which has it. */
const DELEGATED = "delegated";

// any line that means to decide by delegation, complete or not
const DECISION_MARK = /\bDecided by delegation[ \t*]+\d{4}-\d{2}-\d{2}/;
// the choice may wrap over lines, but not into a nested bullet
const CHOICE = String.raw`[^\s*;](?:(?!\n[ \t]*(?:[-*+]|\d+[.)])[ \t])[\s\S])*?`;
const DECISION = new RegExp(
  String.raw`\bDecided by delegation \d{4}-\d{2}-\d{2}:[ \t*]*\([a-z]\)[ \t*]*${CHOICE};\s*reviewer:[ \t*]*[^\s*]`,
);
/** The form of a decision by delegation, as the refusals quote it. */
export const DECISION_FORM = "`Decided by delegation <YYYY-MM-DD>: (<letter>) <choice>; reviewer: <why>`";

/** Whether `text`, with its code masked, holds a line that means to decide by delegation. */
export const meansDelegatedDecision = (text) => DECISION_MARK.test(text);

/** Whether `text`, with its code masked, holds a complete decision by delegation. */
export const isDelegatedDecision = (text) => DECISION.test(text);

/** Whether an issue, as `gh` gives it, has the label `delegated`. */
export const isDelegated = ({ labels }) => labels.some(({ name }) => name === DELEGATED);

/** Why no delegation line counts in a PR that closes the issues `closed`, or undefined when they count. */
export function delegationRefusal({ issues, failed }) {
  const without = issues.filter((issue) => !isDelegated(issue)).map(({ number }) => `#${number}`);
  if (without.length > 0) {
    return `${without.join(", ")} ${without.length === 1 ? "has" : "have"} no label \`${DELEGATED}\``;
  }
  if (failed !== undefined) return failed;
  return issues.length === 0 ? "the body closes no issue of this repository" : undefined;
}

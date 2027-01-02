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
// the same for an approval too, in any spelling: the brake only refuses, so it reads more than what counts
const ANY_MARK = /\b(?:decided|approved)[ \t]+by[ \t]+delegation[ \t*:]+\d{4}-\d{2}-\d{2}/i;
/** The form of a decision by delegation, as the refusals quote it. */
export const DECISION_FORM = "`Decided by delegation <YYYY-MM-DD>: (<letter>) <choice>; reviewer: <why>`";

/** Whether `text`, with its code masked, holds a line that means to decide by delegation. */
export const startsDelegatedDecision = (text) => DECISION_MARK.test(text);

/** Whether `text` holds a line that decides or approves by delegation, complete or not. */
export const mentionsDelegation = (text) => ANY_MARK.test(text);

/** Whether `text`, with its code masked, holds a complete decision by delegation. */
export const isDelegatedDecision = (text) => DECISION.test(text);

// kinds 1 to 3 and a reason on the same line; a number that goes on (`2-3`, `2.5`) is no kind
const APPROVAL = /\bApproved by delegation \d{4}-\d{2}-\d{2}:[ \t*]*kind [1-3](?![\w-]|[./,+–—]\d)[^\n]*[\p{L}\p{N}]/u;
// also a second kind on the line: `kind 2 and 4`, `kind 2; kind 4 too`. A false match costs Artem one question.
// The scan stops at Artem's own approval, whose kind 4 counts
const KIND_4 =
  /\bApproved by delegation\b(?:(?!Approved by Artem)[^\n])*\bkind[ \t]*(?:[1-3][ \t]*(?:[,/+&]|and|or)[ \t]*)?4\b/i;

/** Whether a Frozen-test item's `text`, with its code masked, holds an approval by delegation. */
export const isDelegatedApproval = (text) => APPROVAL.test(text);

/** Whether `text`, with its code masked, approves kind 4 by delegation, which only Artem may. */
export const isDelegatedKind4 = (text) => KIND_4.test(text);

/** Whether an issue, as `gh` gives it, has the label `label`. */
export const hasLabel = ({ labels }, label) => labels.some(({ name }) => name === label);

/** Whether an issue, as `gh` gives it, has the label `delegated`. */
export const isDelegated = (issue) => hasLabel(issue, DELEGATED);

/** Why no delegation line counts in a PR that closes the issues `closed`, or undefined when they count. */
export function delegationRefusal({ issues, failed }) {
  const without = issues.filter((issue) => !isDelegated(issue)).map(({ number }) => `#${number}`);
  if (without.length > 0) {
    return `${without.join(", ")} ${without.length === 1 ? "has" : "have"} no label \`${DELEGATED}\``;
  }
  if (failed !== undefined) return failed;
  // GitHub closes nothing on a `Closes #N` in code or in a comment
  return issues.every(({ quoted }) => quoted) ? "the body closes no issue of this repository" : undefined;
}

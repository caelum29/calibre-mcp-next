// Types for delegation.mjs, so the TypeScript tests can import it without allowJs.

/** An issue a body closes, `quoted` when the body names it only in code or in a comment. */
interface ClosedIssue {
  readonly number: number;
  readonly labels: readonly { readonly name: string }[];
  readonly quoted?: boolean;
}

/** What `gh` gave of the issues a body closes: those it read, and why it stopped when one could not be read. */
export interface ClosedIssues {
  readonly issues: readonly ClosedIssue[];
  readonly failed?: string | undefined;
}

/** The form of a decision by delegation, as the refusals quote it. */
export const DECISION_FORM: string;

/** Whether `text`, with its code masked, holds a line that means to decide by delegation. */
export function startsDelegatedDecision(text: string): boolean;

/** Whether `text` holds a line that decides or approves by delegation, complete or not. */
export function mentionsDelegation(text: string): boolean;

/** Whether `text`, with its code masked, holds a complete decision by delegation. */
export function isDelegatedDecision(text: string): boolean;

/** Whether a Frozen-test item's `text`, with its code masked, holds an approval by delegation. */
export function isDelegatedApproval(text: string): boolean;

/** Whether `text`, with its code masked, approves kind 4 by delegation, which only Artem may. */
export function isDelegatedKind4(text: string): boolean;

/** Whether an issue, as `gh` gives it, has the label `label`. */
export function hasLabel(issue: ClosedIssue, label: string): boolean;

/** Whether an issue, as `gh` gives it, has the label `delegated`. */
export function isDelegated(issue: ClosedIssue): boolean;

/** Why no delegation line counts in a PR that closes the issues `closed`, or undefined when they count. */
export function delegationRefusal(closed: ClosedIssues): string | undefined;

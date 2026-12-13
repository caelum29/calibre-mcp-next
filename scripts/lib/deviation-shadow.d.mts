// Types for deviation-shadow.mjs, so the TypeScript tests can import it without allowJs.

/** Why the job labels nothing: no item to label, or Artem already decided a Deviation. */
export type SkipReason = "no-items" | "decided";

/** The commit Artem froze the classifier rubric at. */
export const PINNED_RUBRIC_COMMIT: string;

/** The git blob of the classifier rubric frozen at 963034e0. */
export const PINNED_RUBRIC_BLOB: string;

/** Why the job does not label `body`, or undefined when it does; a parity re-run labels a decided body too. */
export function skipReason(body: string, options: { parity: boolean }): SkipReason | undefined;

/** Why the rubric with git blob `blob` may not run, or undefined when it is the frozen one. */
export function rubricProblem(blob: string): string | undefined;

/** The workflow artifact's name for the labels of one PR head. */
export function artifactName(run: { pr: number; headSha: string; parity: boolean }): string;

/** Why `value` cannot be the age recipient, or undefined when it can; the value itself is never echoed. */
export function recipientProblem(value: string | undefined): string | undefined;

/** Whether the `claude -p` JSON output `stdout`, an array of events or one result, failed on authentication. */
export function authFailed(stdout: string): boolean;

/** The problem class of an answer that came back but did not parse; the parser's own words may name an item. */
export const NOT_VERDICTS_PROBLEM: string;

/** The annotation when no model labelled: each failed model with its distinct problem classes, never an answer. */
export function noLabelProblem(failures: readonly { model: string; problems: readonly string[] }[]): string;

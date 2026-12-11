// Types for input.mjs, so the TypeScript tests can import it without allowJs.
import type { BodyItem } from "./body.mjs";

/** `diff` with the content of the lockfile and of recorded Content Server responses left out. */
export function filterDiff(diff: string): string;

/** The classifier's user message for one PR, in the form the approved rubric reads; decisions never go in. */
export function classifierInput(items: readonly BodyItem[], diff: string): string;

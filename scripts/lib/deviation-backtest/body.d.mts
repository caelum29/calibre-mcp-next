// Types for body.mjs, so the TypeScript tests can import it without allowJs.

/** The PR body section an item comes from. */
export type Section = "deviation" | "frozen";

/** One top-level bullet of `## Deviations` or `## Frozen-test exception`. */
export interface BodyItem {
  /** `D1`, `D2`… or `F1`, `F2`…, in body order. */
  id: string;
  section: Section;
  /** The bullet with its nested lines, as the classifier sees it: Artem's decision and approval lines removed. */
  text: string;
  /** What Artem wrote after `Decided by Artem <date>:` (`Approved by Artem` for a Frozen-test item), if anything. */
  decision?: string;
}

/** Whether a decision accepted what the PR does (#587 decision 5). */
export type DecisionOutcome = "accept" | "override" | "unreadable";

/** Which version of the body the Deviations' text comes from. */
export type ItemSource = "before-decisions" | "stripped" | "none";

/** The lines under the section's heading up to the next one, comments removed; empty without the section. */
export function sectionLines(body: string, section: Section): string[];

/** The items of `body`'s `## Deviations` and `## Frozen-test exception` sections, Deviations first. */
export function parseDecisions(body: string): BodyItem[];

/** Whether Artem's decision `text` accepts what the PR does, overrides it, or cannot be read. */
export function classifyDecision(text: string): DecisionOutcome;

/**
 * The items of a PR whose body went through `versions` (oldest first, the final body last): each
 * Deviation's text from the last version with no decision yet, when its Deviations line up with the
 * final body's, else the final body stripped; decisions and Frozen-test items from the final body.
 */
export function extractItems(versions: readonly string[]): { source: ItemSource; items: BodyItem[] };

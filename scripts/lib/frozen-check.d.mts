// Types for frozen-check.mjs, so the TypeScript tests can import it without allowJs.
import type { ClosedIssues } from "./delegation.mjs";

/**
 * Where to look: the repository, the ref the branch is compared to, and the PR body if there is one.
 * `against` picks what the RED lines must still be in: HEAD (the CLI and CI) or the staged index (the
 * pre-commit hook), where `excepted` names the files whose changed RED lines are let through. `closed` are
 * the issues the body closes: an approval by delegation counts only when each is labelled `delegated`
 * (ADR-0068), and never without them.
 */
export interface FrozenCheckInput {
  cwd: string;
  base: string;
  body?: string | undefined;
  against?: "HEAD" | "index" | undefined;
  excepted?: readonly string[] | undefined;
  closed?: ClosedIssues | undefined;
}

/** The files whose lines a RED commit freezes. */
export const TEST_FILE: RegExp;

/** The PR body section that explains a changed RED line, as the reports quote it. */
export const HEADING: string;

/**
 * The exit code (1: a RED line changed or removed with no exception, or a Baseline file changed with no
 * reason; 2: git failed) and the report.
 */
export interface FrozenCheckResult {
  code: 0 | 1 | 2;
  report: string;
}

/**
 * Checks that each line a RED commit since `base` added to a test file is still in that file at HEAD,
 * or in the staged index when `against` is `"index"`.
 */
export function frozenCheck(input: FrozenCheckInput): FrozenCheckResult;

/** Whether `body` holds an approval by delegation, so the labels of the issues it closes are needed. */
export function holdsDelegatedApproval(body: string): boolean;

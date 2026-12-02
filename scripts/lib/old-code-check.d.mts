// Types for old-code-check.mjs, so the TypeScript tests can import it without allowJs.
import type { PrBodyCheckResult } from "./pr-body-check.mjs";

/** An issue a PR body closes, as GitHub returns it. */
export interface ClosedIssue {
  readonly number: number;
  readonly body: string;
}

/** The numbers of the issues of `repository` (`owner/repo`) that `body` closes, in its order. */
export function closedIssueNumbers(body: string, repository: string): number[];

/**
 * Checks that `body` gives each old path of the closed issues' `### Old code` sections one bullet with a
 * verdict under `## Old code`.
 */
export function checkOldCode(body: string, issues: readonly ClosedIssue[]): PrBodyCheckResult;

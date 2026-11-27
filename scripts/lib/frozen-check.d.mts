// Types for frozen-check.mjs, so the TypeScript tests can import it without allowJs.

/** Where to look: the repository, the ref the branch is compared to, and the PR body if there is one. */
export interface FrozenCheckInput {
  cwd: string;
  base: string;
  body?: string | undefined;
}

/** The exit code (1: a RED test line changed or removed with no exception) and the lines to print. */
export interface FrozenCheckResult {
  code: 0 | 1;
  report: string;
}

/** Checks that each line a RED commit since `base` added to a test file is still in that file at HEAD. */
export function frozenCheck(input: FrozenCheckInput): FrozenCheckResult;

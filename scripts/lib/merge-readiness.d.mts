// Types for merge-readiness.mjs, so the TypeScript tests can import it without allowJs.

/** The PR: its body, its head and base as git names them in `cwd`, and the branch of origin to fetch first. */
export interface MergeReadinessInput {
  body: string;
  head: string;
  base: string;
  cwd: string;
  refresh?: string | undefined;
}

/**
 * Why the PR must not merge yet, empty when it may; `gitFailed` when git failed rather than the PR;
 * `unread` when a closed issue could not be read, so the hand check was not made.
 */
export interface MergeReadiness {
  problems: string[];
  gitFailed: boolean;
  unread?: string | undefined;
}

/** Why the PR with `body` and `head` must not merge into `base` yet, empty when it may. */
export function mergeReadiness(input: MergeReadinessInput): MergeReadiness;

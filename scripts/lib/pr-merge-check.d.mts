// Types for pr-merge-check.mjs, so the TypeScript tests can import it without allowJs.

/** The commit the `Code review: <sha>` line under `## Test plan` names, or undefined without one. */
export function reviewedCommit(body: string): string | undefined;

/**
 * Why a PR with `body` must not merge yet, one line per reason, empty when it may. `changedFiles` are the
 * files the branch's own commits changed after the reviewed commit, relative to the repo root; `prFiles`, when
 * known, are all the files the PR changes against its base (the merge policy, ADR-0048, reads them).
 */
export function mergeProblems(body: string, changedFiles: readonly string[], prFiles?: readonly string[]): string[];

/** What a body that passed mergeProblems was checked on, for a log line: the review and the Deviations. */
export function mergeRecord(body: string, prFiles?: readonly string[]): string;

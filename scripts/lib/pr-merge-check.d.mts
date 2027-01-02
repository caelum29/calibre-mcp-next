// Types for pr-merge-check.mjs, so the TypeScript tests can import it without allowJs.
import type { ClosedIssues } from "./delegation.mjs";

/** The commit the `Code review: <sha>` line under `## Test plan` names, or undefined without one. */
export function reviewedCommit(body: string): string | undefined;

/**
 * Why a PR with `body` must not merge yet, one line per reason, empty when it may. `changedFiles` are the
 * files the branch's own commits changed after the reviewed commit, relative to the repo root. `closed` are
 * the issues the body closes: a decision by delegation counts only when each is labelled `delegated`
 * (ADR-0068), and never without them.
 */
export function mergeProblems(body: string, changedFiles: readonly string[], closed?: ClosedIssues): string[];

/** Whether `body` holds a line that decides or approves by delegation, complete or not. */
export function holdsDelegationLine(body: string): boolean;

/** What a body that passed mergeProblems was checked on, for a log line: the review and the Deviations. */
export function mergeRecord(body: string): string;

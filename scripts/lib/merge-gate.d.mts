// Types for merge-gate.mjs, so the TypeScript tests can import it without allowJs.

/** The accounts whose PRs may auto-merge: the repo is public, so a stranger's PR never does. */
export const TRUSTED_AUTHORS: string[];
/** The label of a PR the gate let through; merge-gate.yml's `ci-after-merge` job reads the same string. */
export const LABEL_MERGE: string;
/** The label of a PR the gate parked: Artem merges it. */
export const LABEL_PARK: string;
/** Starts the gate's one comment per PR, so a rerun edits it instead of adding another. */
export const MARKER: string;

/** The PR as the gate reads it: `fork` is whether its head lives in another repo. */
export interface GatePr {
  draft: boolean;
  base: string;
  author: string;
  fork: boolean;
  body: string | null;
  /** The API's count of changed files, which a listing is checked against; undefined parks the PR. */
  changedFiles: number | undefined;
}

export interface GateDecision {
  merge: boolean;
  label: string;
  comment: string;
}

/** The PR the gate judges, from the API's JSON for it; what is missing counts against the PR. */
export function prFromApi(data: unknown): GatePr;

/** What the gate does with a PR: `merge`, the `label` to hold and the `comment` to show. */
export function gateDecision(input: { pr: GatePr; files: readonly string[] }): GateDecision;

/** The parked decision for a run that could not read the PR: auto-merge goes off, nothing is let through. */
export function failedDecision(reason: string): GateDecision;

export interface GhRun {
  status: number;
  stdout: string;
  stderr: string;
}

/**
 * Carries the decision out through `run(args)`, which runs `gh`, and returns what failed: a parked PR gets
 * auto-merge off first, a PR let through gets it on last.
 */
export function applyDecision(input: {
  repo: string;
  number: number;
  decision: GateDecision;
  run: (args: string[]) => GhRun;
}): string[];

// Types for merge-gate.mjs, so the TypeScript tests can import it without allowJs.

export const TRUSTED_AUTHORS: string[];
export const LABEL_MERGE: string;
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
}

export interface GateDecision {
  merge: boolean;
  label: string;
  comment: string;
}

/** What the gate does with a PR: `merge`, the `label` to hold and the `comment` to show. */
export function gateDecision(input: { pr: GatePr; files: readonly string[] }): GateDecision;

export interface GhRun {
  status: number;
  stdout: string;
  stderr: string;
}

/** Carries the decision out through `run(args)`, which runs `gh`: labels, the one comment, then auto-merge on or off. */
export function applyDecision(input: {
  repo: string;
  number: number;
  decision: GateDecision;
  run: (args: string[]) => GhRun;
}): void;

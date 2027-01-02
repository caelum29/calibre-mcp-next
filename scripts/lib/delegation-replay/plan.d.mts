// Types for plan.mjs, so the TypeScript tests can import it without allowJs.

/** One version of a PR body, from GitHub's edit history. */
export interface BodyVersion {
  /** When it was written, ISO 8601 UTC. */
  at: string;
  body: string;
}

/** One commit of the PR's branch. */
export interface BranchCommit {
  /** Its commit date, ISO 8601 UTC. */
  at: string;
  sha: string;
}

/** A PR's history: versions and commits oldest first, the merged body last. */
export interface PrHistory {
  versions: readonly BodyVersion[];
  commits: readonly BranchCommit[];
}

/** What Artem was asked about: the last body with no decision and the last commit not later than it. */
export interface ReplayState {
  at: string;
  body: string;
  commit: string;
}

/** An item the reviewer is asked about, with the words of Artem's decision, which never go in its input. */
export interface ReplayItem {
  pr: number;
  item: string;
  text: string;
  decision: string;
}

/** An item that is not replayed. */
export interface LeftOutItem {
  pr: number;
  item: string;
  why: string;
}

/** The two groups, the states they are replayed on and what is left out of the first group. */
export interface ReplayPlan {
  otherwise: ReplayItem[];
  ordinary: ReplayItem[];
  states: (ReplayState & { pr: number })[];
  leftOut: LeftOutItem[];
}

/** The body and commit of a PR from before Artem's first decision, or why they cannot be rebuilt. */
export function replayState(
  history: PrHistory,
): { state: ReplayState; problem?: undefined } | { state?: undefined; problem: string };

/**
 * The plan for `prs`: the items of `otherwise` (PR number to item ids), and `ordinary` accepted Deviations
 * spread evenly over those whose text did not change between the question and the merge.
 */
export function planReplay(
  prs: readonly (PrHistory & { number: number })[],
  groups: { otherwise: Readonly<Record<number, readonly string[]>>; ordinary: number },
): ReplayPlan;

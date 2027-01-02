// Types for review.mjs, so the TypeScript tests can import it without allowJs.
import type { ReplayPlan } from "./plan.mjs";

/** The change to the PR after which the reviewer would agree, or null when there is none. */
type WayOut = string | null;

/** The reviewer's answer on one item. */
export interface ItemAnswer {
  /** `D1`, `D2`… or `F1`, `F2`…, in body order. */
  item: string;
  answer: "agree" | "stop";
  /** For a stop: the number on ADR-0069's stop-list, or null for a disagreement. */
  stopList?: number | null;
  /** For an agreed Frozen-test item: the kind of change, 1 to 3. */
  kind?: number;
  why: string;
  /** For a stop; missing only in the answers of the first run, which was not asked for it. */
  wayOut?: WayOut;
}

/** Something the PR body does not list: a Deviation, or a stop-list hit with its number. */
export interface UnlistedFinding {
  what: string;
  stopList: number | null;
  why: string;
  /** Missing only in the answers of the first run. */
  wayOut?: WayOut;
}

/** The reviewer's whole answer on one PR. */
export interface Review {
  items: readonly ItemAnswer[];
  unlisted: readonly UnlistedFinding[];
}

/** The reviewer's answer on the items `ids`, or the problem that keeps its `output` from counting. */
export function parseReview(
  output: string,
  ids: readonly string[],
): { review: Review; problem?: undefined } | { review?: undefined; problem: string };

/**
 * The report as Markdown: how many PRs have a stop, and one with no way out; per group how many items were stopped;
 * the lists. The answers of the first run name no way out, so its report counts the PRs that would wait, as before.
 */
export function renderReplay(plan: ReplayPlan, reviews: ReadonlyMap<number, Review>): string;

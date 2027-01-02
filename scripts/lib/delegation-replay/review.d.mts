// Types for review.mjs, so the TypeScript tests can import it without allowJs.
import type { ReplayPlan } from "./plan.mjs";

/** The reviewer's answer on one item. */
export interface ItemAnswer {
  /** `D1`, `D2`… or `F1`, `F2`…, in body order. */
  item: string;
  answer: "agree" | "stop";
  /** For a stop: the number on ADR-0068's stop-list, or null for a disagreement. */
  stopList?: number | null;
  /** For an agreed Frozen-test item: the kind of change, 1 to 3. */
  kind?: number;
  why: string;
}

/** Something the PR body does not list: a Deviation, or a stop-list hit with its number. */
export interface UnlistedFinding {
  what: string;
  stopList: number | null;
  why: string;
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

/** The report as Markdown: how many PRs would wait, per group how many items were stopped, and the lists. */
export function renderReplay(plan: ReplayPlan, reviews: ReadonlyMap<number, Review>): string;

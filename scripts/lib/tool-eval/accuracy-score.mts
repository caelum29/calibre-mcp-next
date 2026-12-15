// The query-accuracy eval's scorer (#469): three numbers per case and no combined score: success
// (the agent's answer holds exactly the expected Book set), tool calls, and the characters of every
// tool result's text. Two runs compare lexicographically on them. Pure: no model, no server.
import type { AccuracyCase } from "./accuracy-case.mjs";
import type { CaseTags } from "./case.mjs";
import type { RecordedCall } from "./score.mjs";

/** A Book set read live, or why it could not be. */
export type BookSet = { ok: true; books: number[] } | { ok: false; error: string };

/** What one case's run gives the scorer. */
export interface PlayedSearch {
  calls: readonly RecordedCall[];
  /** The text of every tool result the model was shown. */
  results: readonly string[];
  expected: BookSet;
  /** The Book set of the case's answer call re-run live; undefined when the model made none. */
  answer: BookSet | undefined;
}

/** One case's three scores. */
export interface AccuracyScore {
  caseId: string;
  tags: CaseTags;
  success: boolean;
  calls: number;
  characters: number;
  /** Why it did not succeed. */
  failure?: string | undefined;
}

/** What two runs (or two cases) compare on. */
export interface Ranked {
  succeeded: number;
  calls: number;
  characters: number;
}

/** A run's sums. */
export interface AccuracyTotals extends Ranked {
  total: number;
}

/** The tool whose last call is the case's answer. */
export function answerTool(evalCase: AccuracyCase): string {
  throw new Error(`not implemented: answerTool of ${evalCase.id}`);
}

/** The last call of the case's answer tool, which the runner re-runs live. */
export function answerCall(evalCase: AccuracyCase, calls: readonly RecordedCall[]): RecordedCall | undefined {
  throw new Error(`not implemented: answerCall of ${evalCase.id} over ${calls.length} calls`);
}

/** Scores one case. */
export function scoreAccuracy(evalCase: AccuracyCase, played: PlayedSearch): AccuracyScore {
  throw new Error(`not implemented: scoreAccuracy of ${evalCase.id} with ${played.calls.length} calls`);
}

/** The sums of a run's scores. */
export function accuracyTotals(scores: readonly AccuracyScore[]): AccuracyTotals {
  throw new Error(`not implemented: accuracyTotals of ${scores.length} scores`);
}

/** Below 0 when `a` ranks first: more successes, then fewer calls, then fewer characters. */
export function compareAccuracy(a: Ranked, b: Ranked): number {
  throw new Error(`not implemented: compareAccuracy of ${a.calls} and ${b.calls}`);
}

// The scorer of the journey cases (#975): a run passes when a tool result of it holds what the case
// asks for; a case's runs sum up to its passes and its median calls and characters. Pure.
import type { AccuracyScore } from "./accuracy-score.mjs";
import type { CaseTags, JsonObject } from "./case.mjs";
import type { JourneyCase } from "./journey-case.mjs";
import type { RecordedCall } from "./score.mjs";

/** One tool result of a run, as the model was shown it. */
export interface JourneyResult {
  tool: string;
  text: string;
  isError: boolean;
  structured?: JsonObject | undefined;
}

/** What one run gives the scorer. */
export interface PlayedJourney {
  calls: readonly RecordedCall[];
  results: readonly JourneyResult[];
}

/** One run's scores; `failure` says what the agent did instead. */
export type JourneyScore = AccuracyScore;

/** One case over its runs: `success` when most runs passed, calls and characters as medians. */
export interface JourneyCaseScore {
  caseId: string;
  tags: CaseTags;
  budget: number;
  passes: number;
  runs: number;
  success: boolean;
  calls: number;
  characters: number;
  overBudget: boolean;
  /** One line per failed run. */
  failures: string[];
}

/** Scores one run. */
export function scoreJourney(evalCase: JourneyCase, played: PlayedJourney): JourneyScore {
  throw new Error(`not implemented: ${evalCase.id} ${played.calls.length}`);
}

/** Sums up a case's runs. */
export function summarizeRuns(evalCase: JourneyCase, runs: readonly JourneyScore[]): JourneyCaseScore {
  throw new Error(`not implemented: ${evalCase.id} ${runs.length}`);
}

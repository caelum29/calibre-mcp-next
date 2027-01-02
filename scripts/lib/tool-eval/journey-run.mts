// The journey part of a tool-eval run (#975): each case played several times in each mode like a
// tool-selection case, each run scored from its tool results, then summed to passes and medians.
import { accuracyTotals } from "./accuracy-score.mjs";
import type { CatalogTool } from "./case.mjs";
import { costOf } from "./cost.mjs";
import type { JourneyCase } from "./journey-case.mjs";
import { scoreJourney, summarizeRuns, type JourneyCaseScore, type JourneyScore } from "./journey-score.mjs";
import { playCase } from "./play.mjs";
import type { JourneyModeRun, JourneyRun, Mode, ToolEvalPorts, ToolEvalRequest } from "./run.mjs";
import { addUsage, ZERO_USAGE } from "./usage.mjs";

/** One run of a model is noisy: a journey is measured over this many (#855, Q7). */
const RUNS = 3;
/** The runner stops a journey this many calls past its budget, so one extra search still counts as found (#855, Q2). */
const STOP_PAST_BUDGET = 3;

/** Every journey case in one mode, scored and priced. */
async function runMode(
  ports: ToolEvalPorts,
  play: { cases: readonly JourneyCase[]; catalog: readonly CatalogTool[]; onProgress: ToolEvalRequest["onProgress"] },
  mode: Mode,
): Promise<JourneyModeRun> {
  const scores: JourneyCaseScore[] = [];
  let usage = ZERO_USAGE;
  for (const journey of play.cases) {
    const { id, request, expect } = journey;
    const task = { id, request, budget: expect.budget, stopAt: expect.budget + STOP_PAST_BUDGET };
    const runs: JourneyScore[] = [];
    for (let run = 0; run < RUNS; run += 1) {
      const played = await playCase(ports, { task, mode, catalog: play.catalog });
      usage = addUsage(usage, played.usage);
      runs.push(scoreJourney(journey, { calls: played.calls, results: played.toolResults }));
    }
    scores.push(summarizeRuns(journey, runs));
    play.onProgress?.(scores.length, play.cases.length);
  }
  return { mode, scores, totals: accuracyTotals(scores), usage, costUsd: costOf(ports.model.id, usage) };
}

/** Plays the journey cases in every mode of the request. */
export async function runJourneys(
  ports: ToolEvalPorts,
  request: ToolEvalRequest,
  journeys: NonNullable<ToolEvalRequest["journeys"]>,
): Promise<JourneyRun> {
  const play = { cases: journeys.cases, catalog: request.catalog, onProgress: request.onProgress };
  const modes: JourneyModeRun[] = [];
  for (const mode of request.modes) modes.push(await runMode(ports, play, mode));
  return { datasetVersion: journeys.datasetVersion, caseCount: journeys.cases.length, modes };
}

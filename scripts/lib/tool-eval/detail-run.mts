// The detail part of a tool-eval run (#660): each Field-question case played in each mode like a
// tool-selection case, its final answer text scored against the expected facts, its characters split
// per tool name, and the scores summed per mode and priced. Nothing is read live: the facts are in the case.
import type { DetailCase } from "./accuracy-case.mjs";
import { accuracyTotals } from "./accuracy-score.mjs";
import type { CatalogTool } from "./case.mjs";
import { costOf } from "./cost.mjs";
import { scoreDetail, type DetailScore } from "./detail-score.mjs";
import { playCase } from "./play.mjs";
import type { DetailModeRun, DetailRun, Mode, ToolEvalPorts, ToolEvalRequest } from "./run.mjs";
import { addUsage, ZERO_USAGE } from "./usage.mjs";

/** Every detail case in one mode, scored and priced. */
async function runMode(
  ports: ToolEvalPorts,
  play: { cases: readonly DetailCase[]; catalog: readonly CatalogTool[]; onProgress: ToolEvalRequest["onProgress"] },
  mode: Mode,
): Promise<DetailModeRun> {
  const scores: DetailScore[] = [];
  let usage = ZERO_USAGE;
  for (const detailCase of play.cases) {
    const { id, request, expect } = detailCase;
    const task = { id, request, budget: expect.budget };
    const played = await playCase(ports, { task, mode, catalog: play.catalog });
    usage = addUsage(usage, played.usage);
    scores.push(scoreDetail(detailCase, { calls: played.calls, results: played.toolResults, answer: played.answer }));
    play.onProgress?.(scores.length, play.cases.length);
  }
  return { mode, scores, totals: accuracyTotals(scores), usage, costUsd: costOf(ports.model.id, usage) };
}

/** Plays the detail cases in every mode of the request. */
export async function runDetail(
  ports: ToolEvalPorts,
  request: ToolEvalRequest,
  detail: NonNullable<ToolEvalRequest["detail"]>,
): Promise<DetailRun> {
  const play = { cases: detail.cases, catalog: request.catalog, onProgress: request.onProgress };
  const modes: DetailModeRun[] = [];
  for (const mode of request.modes) modes.push(await runMode(ports, play, mode));
  return { datasetVersion: detail.datasetVersion, caseCount: detail.cases.length, modes };
}

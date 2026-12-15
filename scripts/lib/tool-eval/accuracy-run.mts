// The query-accuracy part of a tool-eval run (#469): each case played in each mode like a
// tool-selection case, its expected Book set read live (unless it lists fixed ids), its answer (the
// last search call) re-run live, and the three scores summed per mode and priced.
import type { AccuracyCase } from "./accuracy-case.mjs";
import { accuracyTotals, answerCall, scoreAccuracy, type AccuracyScore, type BookSet } from "./accuracy-score.mjs";
import type { CatalogTool } from "./case.mjs";
import { costOf } from "./cost.mjs";
import { playCase } from "./play.mjs";
import type { AccuracyModeRun, AccuracyPorts, AccuracyRun, Mode, ToolEvalPorts, ToolEvalRequest } from "./run.mjs";
import { addUsage, ZERO_USAGE } from "./usage.mjs";

/** The case's expected Book set: its fixed ids, or its reference read live. */
function expectedOf(evalCase: AccuracyCase, live: AccuracyPorts): Promise<BookSet> | BookSet {
  const { expect } = evalCase;
  return expect.kind === "reference" ? live.reference(expect.reference) : { ok: true, books: expect.books };
}

/** Every query-accuracy case in one mode, scored and priced. */
async function runMode(
  ports: ToolEvalPorts & { accuracy: AccuracyPorts },
  play: { cases: readonly AccuracyCase[]; catalog: readonly CatalogTool[]; onProgress: ToolEvalRequest["onProgress"] },
  mode: Mode,
): Promise<AccuracyModeRun> {
  const scores: AccuracyScore[] = [];
  let usage = ZERO_USAGE;
  for (const evalCase of play.cases) {
    const { id, request, expect } = evalCase;
    const task = { id, request, budget: expect.budget };
    // read before the agent runs, so a relative date means the same moment for both
    const expected = await expectedOf(evalCase, ports.accuracy);
    const played = await playCase(ports, { task, mode, catalog: play.catalog });
    usage = addUsage(usage, played.usage);
    // the answer is a call that ran: the model never saw what a call past its budget would give
    const call = answerCall(evalCase, played.ran);
    const answer = call && (await ports.accuracy.answer(call));
    scores.push(scoreAccuracy(evalCase, { calls: played.calls, results: played.results, expected, answer }));
    play.onProgress?.(scores.length, play.cases.length);
  }
  const totals = accuracyTotals(scores);
  return { mode, scores, totals, usage, costUsd: costOf(ports.model.id, usage) };
}

/** Plays the query-accuracy cases in every mode of the request. */
export async function runAccuracy(
  ports: ToolEvalPorts,
  request: ToolEvalRequest,
  accuracy: NonNullable<ToolEvalRequest["accuracy"]>,
): Promise<AccuracyRun> {
  const live = ports.accuracy;
  if (live === undefined) throw new Error("query-accuracy cases need the accuracy ports to read Book sets live");
  const play = { cases: accuracy.cases, catalog: request.catalog, onProgress: request.onProgress };
  const modes: AccuracyModeRun[] = [];
  for (const mode of request.modes) modes.push(await runMode({ ...ports, accuracy: live }, play, mode));
  return { datasetVersion: accuracy.datasetVersion, caseCount: accuracy.cases.length, modes };
}

// The tool-selection eval's runner (#25): plays each case against a model in two modes (all tools
// loaded; deferred behind tool search), feeds read results back, ends a case at its first write without
// running it, and scores and prices each mode. A path filter skips the run when a change touches no
// tool surface. The model and the tools are ports: a stub in tests, the Claude API and the server live.
import type { AccuracyCase, DetailCase } from "./accuracy-case.mjs";
import type { AccuracyScore, AccuracyTotals, BookSet } from "./accuracy-score.mjs";
import type { CatalogTool, EvalCase, JsonObject } from "./case.mjs";
import type { DetailScore } from "./detail-score.mjs";
import { costOf } from "./cost.mjs";
import type { JourneyCase } from "./journey-case.mjs";
import type { JourneyCaseScore } from "./journey-score.mjs";
import { runAccuracy } from "./accuracy-run.mjs";
import { runDetail } from "./detail-run.mjs";
import { runJourneys } from "./journey-run.mjs";
import { playCase } from "./play.mjs";
import { scoreCase, summarize, withOutput, type CaseScore, type RecordedCall, type Summary } from "./score.mjs";
import { addUsage, ZERO_USAGE } from "./usage.mjs";

/** How the model meets the tools: all loaded up front, or deferred behind tool search. */
export type Mode = "all" | "deferred";

/** Tokens one turn or one run used, as the API bills them. */
export interface Usage {
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  cacheWriteTokens: number;
}

/** A tool call in one model turn, with the id its result answers. */
export interface ModelCall {
  id: string;
  tool: string;
  arguments: JsonObject;
}

/** One tool search the API ran for the model (deferred mode): not a call, so never scored. */
export interface ToolSearch {
  query: string;
  /** The tool names that came back. */
  tools: string[];
  /** Why the search gave no result. */
  error?: string;
  /** How many client calls came before it: in its turn here, in the whole case in a `PlayedCase`. */
  callsBefore: number;
  /** Set while its result has not come: the id a later turn's `lateResults` names. */
  pending?: string;
}

/** The result of an earlier turn's search: the API sends it late when a client call ran beside the search. */
export interface LateSearchResult extends Pick<ToolSearch, "tools" | "error"> {
  id: string;
}

/** One model turn: the calls it made (none ends the case), the tool searches behind them, its tokens. */
export interface ModelTurn {
  calls: ModelCall[];
  searches?: ToolSearch[];
  lateResults?: LateSearchResult[];
  /** The turn's text blocks: the answer, when the turn makes no call. */
  text?: string;
  usage: Usage;
}

/** What a tool call returned, as the model is shown it. */
export interface ToolOutcome {
  text: string;
  isError: boolean;
  /** The result's structuredContent, which the query-accuracy eval reads Book ids from; never shown to the model. */
  structured?: JsonObject | undefined;
}

/** One case's conversation: the first `next` gets no results, each later one the last turn's. */
export interface ModelSession {
  next(results: (ToolOutcome & { id: string })[]): Promise<ModelTurn>;
}

/** The model under test. */
export interface SelectionModel {
  readonly id: string;
  start(conversation: {
    request: string;
    mode: Mode;
    catalog: readonly CatalogTool[];
    /** The server's `instructions`, when it sends any. */
    instructions?: string | undefined;
  }): ModelSession;
}

/** Runs a read tool call against the server; the runner never hands it a write. */
export interface ToolRunner {
  call(recorded: RecordedCall): Promise<ToolOutcome>;
}

/** What the query-accuracy cases read live (#469): the expected Book set, and the agent's answer. */
export interface AccuracyPorts {
  /** The Books a Calibre Search expression selects on the Test library. */
  reference(expression: string): Promise<BookSet>;
  /** The Book set the agent's last search call selects, re-run live. */
  answer(call: RecordedCall): Promise<BookSet>;
}

/** What the runner works through. */
export interface ToolEvalPorts {
  model: SelectionModel;
  tools: ToolRunner;
  instructions?: string | undefined;
  /** The server with the Write gate off, for the cases that ask for it. */
  writesOff?: ServerSide | undefined;
  /** Needed when the request holds query-accuracy cases. */
  accuracy?: AccuracyPorts | undefined;
}

/** What one case meets of a server: the tools offered to the model, and the runner of its reads. */
export interface ServerSide {
  catalog: readonly CatalogTool[];
  tools: ToolRunner;
  instructions?: string | undefined;
}

/** What to run. */
export interface ToolEvalRequest {
  cases: readonly EvalCase[];
  catalog: readonly CatalogTool[];
  modes: readonly Mode[];
  /** Names the frozen case set the scores belong to. */
  datasetVersion: string;
  /** Called after each case, for a progress line. */
  onProgress?: ((done: number, total: number) => void) | undefined;
  /** The query-accuracy cases, played in the same modes, scored and reported apart (#469). */
  accuracy?: { cases: readonly AccuracyCase[]; datasetVersion: string } | undefined;
  /** The detail cases (#660), played in the same modes and reported apart from every other score. */
  detail?: { cases: readonly DetailCase[]; datasetVersion: string } | undefined;
  /** The journey cases (#975), each run several times in every mode and reported apart. */
  journeys?: { cases: readonly JourneyCase[]; datasetVersion: string } | undefined;
}

/** One mode's query-accuracy scores, their sums, tokens and cost. */
export interface AccuracyModeRun {
  mode: Mode;
  scores: AccuracyScore[];
  totals: AccuracyTotals;
  usage: Usage;
  costUsd: number | undefined;
}

/** The query-accuracy part of a run. */
export interface AccuracyRun {
  datasetVersion: string;
  caseCount: number;
  modes: AccuracyModeRun[];
}

/** One mode's detail scores, their sums, tokens and cost (#660). */
export interface DetailModeRun {
  mode: Mode;
  scores: DetailScore[];
  totals: AccuracyTotals;
  usage: Usage;
  costUsd: number | undefined;
}

/** The detail part of a run (#660). */
export interface DetailRun {
  datasetVersion: string;
  caseCount: number;
  modes: DetailModeRun[];
}

/** One mode's journey scores, their sums over the medians, tokens and cost (#975). */
export interface JourneyModeRun {
  mode: Mode;
  scores: JourneyCaseScore[];
  totals: AccuracyTotals;
  usage: Usage;
  costUsd: number | undefined;
}

/** The journey part of a run (#975). */
export interface JourneyRun {
  datasetVersion: string;
  caseCount: number;
  modes: JourneyModeRun[];
}

/** A case's score with the tool searches behind its calls; `callsBefore` counts the whole case. */
export interface PlayedCase extends CaseScore {
  searches: ToolSearch[];
  /** The model's last text block: what it said when it made no call (#655). */
  answer: string;
}

/** One mode's scores, pass rates, tokens and cost (undefined when the model has no price). */
export interface ModeRun {
  mode: Mode;
  scores: PlayedCase[];
  summary: Summary;
  usage: Usage;
  costUsd: number | undefined;
}

/** A whole run. */
export interface ToolEvalRun {
  model: string;
  datasetVersion: string;
  caseCount: number;
  modes: ModeRun[];
  /** Set when the request held query-accuracy cases. */
  accuracy?: AccuracyRun | undefined;
  /** Set when the request held detail cases (#660). */
  detail?: DetailRun | undefined;
  /** Set when the request held journey cases (#975). */
  journeys?: JourneyRun | undefined;
  usage: Usage;
  costUsd: number | undefined;
}

export { addUsage, ZERO_USAGE } from "./usage.mjs";

/** Every case in one mode, scored and priced. */
async function runMode(ports: ToolEvalPorts, request: ToolEvalRequest, mode: Mode): Promise<ModeRun> {
  const scores: PlayedCase[] = [];
  let usage = ZERO_USAGE;
  for (const evalCase of request.cases) {
    const { id, request: prompt, writeGate } = evalCase;
    const budget = evalCase.expect.budget ?? evalCase.expect.chain.length + 1;
    const played = await playCase(ports, {
      task: { id, request: prompt, writeGate, budget },
      mode,
      catalog: request.catalog,
    });
    usage = addUsage(usage, played.usage);
    // writes are judged by the whole catalog: a write tool the case was not offered is still a write
    const scored = scoreCase(evalCase, played.calls, request.catalog);
    scores.push({ ...withOutput(scored, evalCase, played), searches: played.searches, answer: played.answer });
    request.onProgress?.(scores.length, request.cases.length);
  }
  return { mode, scores, summary: summarize(scores), usage, costUsd: costOf(ports.model.id, usage) };
}

/** Play every case in every mode and score it. */
export async function runToolEval(ports: ToolEvalPorts, request: ToolEvalRequest): Promise<ToolEvalRun> {
  const modes: ModeRun[] = [];
  // a run of query-accuracy, detail or journey cases alone plays no tool-selection mode, not even an empty one
  const others = [request.accuracy, request.detail, request.journeys];
  const selection = request.cases.length > 0 || others.every((cases) => cases === undefined);
  for (const mode of selection ? request.modes : []) modes.push(await runMode(ports, request, mode));
  const accuracy = request.accuracy && (await runAccuracy(ports, request, request.accuracy));
  const detail = request.detail && (await runDetail(ports, request, request.detail));
  const journeys = request.journeys && (await runJourneys(ports, request, request.journeys));
  const runs = [...modes, ...[accuracy, detail, journeys].flatMap((part) => [...(part?.modes ?? [])])];
  const usage = runs.map((run) => run.usage).reduce(addUsage, ZERO_USAGE);
  const { datasetVersion } = request;
  const run = { model: ports.model.id, datasetVersion, caseCount: request.cases.length, modes, usage };
  const parts = { ...(accuracy && { accuracy }), ...(detail && { detail }), ...(journeys && { journeys }) };
  return { ...run, ...parts, costUsd: costOf(ports.model.id, usage) };
}

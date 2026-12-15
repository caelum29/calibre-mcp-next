// The tool-selection eval's runner (#25): plays each case against a model in two modes (all tools
// loaded; deferred behind tool search), feeds read results back, ends a case at its first write without
// running it, and scores and prices each mode. A path filter skips the run when a change touches no
// tool surface. The model and the tools are ports: a stub in tests, the Claude API and the server live.
import type { AccuracyCase } from "./accuracy-case.mjs";
import type { AccuracyScore, AccuracyTotals, BookSet } from "./accuracy-score.mjs";
import type { CatalogTool, EvalCase, JsonObject } from "./case.mjs";
import { costOf } from "./cost.mjs";
import { scoreCase, summarize, withOutput, type CaseScore, type RecordedCall, type Summary } from "./score.mjs";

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

/** A case's score with the tool searches behind its calls; `callsBefore` counts the whole case. */
export interface PlayedCase extends CaseScore {
  searches: ToolSearch[];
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
  usage: Usage;
  costUsd: number | undefined;
}

/** No tokens: where a sum of usages starts. */
export const ZERO_USAGE: Usage = { inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0 };

/** Two usages added field by field. */
export function addUsage(a: Usage, b: Usage): Usage {
  return {
    inputTokens: a.inputTokens + b.inputTokens,
    outputTokens: a.outputTokens + b.outputTokens,
    cacheReadTokens: a.cacheReadTokens + b.cacheReadTokens,
    cacheWriteTokens: a.cacheWriteTokens + b.cacheWriteTokens,
  };
}

/** The tools the runner may run: listed, with readOnlyHint true. Anything else is never sent. */
const readTools = (catalog: readonly CatalogTool[]): ReadonlySet<string> =>
  new Set(catalog.flatMap((tool) => (tool.annotations?.readOnlyHint === true ? [tool.name] : [])));

/** The searches so far with a turn's late results put on the ones that waited for them. */
function settle(searches: readonly ToolSearch[], late: readonly LateSearchResult[] = []): ToolSearch[] {
  return searches.map((search) => {
    const result = late.find(({ id }) => id === search.pending);
    if (result === undefined) return search;
    const { query, callsBefore } = search;
    const { id: _, ...outcome } = result;
    return { query, callsBefore, ...outcome };
  });
}

/** The server a case runs against: the one with writes off only when the case asks for it. */
function sideOf(ports: ToolEvalPorts, evalCase: EvalCase, catalog: readonly CatalogTool[]): ServerSide {
  if (evalCase.writeGate !== "off") return { catalog, tools: ports.tools, instructions: ports.instructions };
  if (ports.writesOff === undefined) throw new Error(`${evalCase.id}: no server with the Write gate off was given`);
  return ports.writesOff;
}

/** One case in one mode: the model's turns until it calls nothing, calls a write or is past its budget. */
async function playCase(
  ports: ToolEvalPorts,
  conversation: { evalCase: EvalCase; mode: Mode; catalog: readonly CatalogTool[] },
) {
  const { evalCase, mode, catalog } = conversation;
  const side = sideOf(ports, evalCase, catalog);
  const { instructions } = side;
  const session = ports.model.start({ request: evalCase.request, mode, catalog: side.catalog, instructions });
  // one call past the budget is enough to fail it; more would only cost tokens
  const cap = (evalCase.expect.budget ?? evalCase.expect.chain.length + 1) + 1;
  const reads = readTools(side.catalog);
  let answerText = "";
  const calls: RecordedCall[] = [];
  let searches: ToolSearch[] = [];
  let usage = ZERO_USAGE;
  let results: (ToolOutcome & { id: string })[] = [];
  for (;;) {
    const turn = await session.next(results);
    usage = addUsage(usage, turn.usage);
    // before the break: the model can search and then answer without a call
    const made = (turn.searches ?? []).map((s) => ({ ...s, callsBefore: s.callsBefore + calls.length }));
    searches = [...settle(searches, turn.lateResults), ...made];
    answerText = turn.text ?? "";
    if (turn.calls.length === 0) break;
    calls.push(...turn.calls.map(({ tool, arguments: args }) => ({ tool, arguments: args })));
    // a case expects nothing after its write, and any reply to one would draw calls a real client never sees;
    // this is also what keeps a write off the server
    const holdsWrite = turn.calls.some(({ tool }) => !reads.has(tool));
    if (holdsWrite || calls.length >= cap) break;
    results = [];
    for (const { id, tool, arguments: args } of turn.calls) {
      results.push({ id, ...(await side.tools.call({ tool, arguments: args })) });
    }
  }
  return { calls, searches, usage, answer: answerText };
}

/** Every case in one mode, scored and priced. */
async function runMode(ports: ToolEvalPorts, request: ToolEvalRequest, mode: Mode): Promise<ModeRun> {
  const scores: PlayedCase[] = [];
  let usage = ZERO_USAGE;
  for (const evalCase of request.cases) {
    const played = await playCase(ports, { evalCase, mode, catalog: request.catalog });
    usage = addUsage(usage, played.usage);
    // writes are judged by the whole catalog: a write tool the case was not offered is still a write
    const scored = scoreCase(evalCase, played.calls, request.catalog);
    scores.push({ ...withOutput(scored, evalCase, played), searches: played.searches });
    request.onProgress?.(scores.length, request.cases.length);
  }
  return { mode, scores, summary: summarize(scores), usage, costUsd: costOf(ports.model.id, usage) };
}

/** Play every case in every mode and score it. */
export async function runToolEval(ports: ToolEvalPorts, request: ToolEvalRequest): Promise<ToolEvalRun> {
  const modes: ModeRun[] = [];
  for (const mode of request.modes) modes.push(await runMode(ports, request, mode));
  const usage = modes.map((run) => run.usage).reduce(addUsage, ZERO_USAGE);
  const { datasetVersion } = request;
  const run = { model: ports.model.id, datasetVersion, caseCount: request.cases.length, modes, usage };
  return { ...run, costUsd: costOf(ports.model.id, usage) };
}

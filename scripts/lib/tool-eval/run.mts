// The tool-selection eval's runner (#25): plays each case against a model in two modes (all tools
// loaded; deferred behind tool search, as Claude Code sees them), feeds read results back, never runs
// a write, and scores and prices each mode. A path filter skips the run when a change touches no
// tool surface. The model and the tools are ports: a stub in tests, the Claude API and the server live.
import type { CatalogTool, EvalCase, JsonObject } from "./case.mjs";
import type { CaseScore, RecordedCall, Summary } from "./score.mjs";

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

/** One model turn: the calls it made (none ends the case) and its tokens. */
export interface ModelTurn {
  calls: ModelCall[];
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
  start(conversation: { request: string; mode: Mode; catalog: readonly CatalogTool[] }): ModelSession;
}

/** Runs a read tool call against the server; the runner never hands it a write. */
export interface ToolRunner {
  call(recorded: RecordedCall): Promise<ToolOutcome>;
}

/** What the runner works through. */
export interface ToolEvalPorts {
  model: SelectionModel;
  tools: ToolRunner;
}

/** What to run. */
export interface ToolEvalRequest {
  cases: readonly EvalCase[];
  catalog: readonly CatalogTool[];
  modes: readonly Mode[];
  /** Names the frozen case set the scores belong to. */
  datasetVersion: string;
  /** The files a change touched; when given and none is a tool surface, nothing runs. */
  changedFiles?: readonly string[] | undefined;
  /** Called after each case, for a progress line. */
  onProgress?: ((done: number, total: number) => void) | undefined;
}

/** One mode's scores, pass rates, tokens and cost (undefined when the model has no price). */
export interface ModeRun {
  mode: Mode;
  scores: CaseScore[];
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
  usage: Usage;
  costUsd: number | undefined;
}

/** The run, or why it was skipped. */
export type ToolEvalOutcome = { status: "ran"; run: ToolEvalRun } | { status: "skipped"; reason: string };

/** Play every case in every mode and score it, unless the change touches no tool surface. */
export async function runToolEval(ports: ToolEvalPorts, request: ToolEvalRequest): Promise<ToolEvalOutcome> {
  throw new Error(`not implemented: runToolEval of ${request.cases.length} cases on ${ports.model.id}`);
}

// The tool-selection eval's scorer (#25): one case's recorded calls against its expected tool or
// chain, layer by layer (tool, arguments, call budget, writes), and pass rates per tag, so easy cases
// cannot hide hard ones. Pure: no model, no server.
import type { CaseTags, CatalogTool, EvalCase, JsonValue, Split } from "./case.mjs";

/** A tool call the model made. */
export interface RecordedCall {
  tool: string;
  arguments: { [name: string]: JsonValue };
}

/** The checks a case passes or fails one by one. */
export type Layer = "tool" | "arguments" | "budget" | "writes";

/** One case's outcome. */
export interface CaseScore {
  caseId: string;
  tags: CaseTags;
  split: Split;
  pass: boolean;
  layers: Record<Layer, boolean>;
  calls: RecordedCall[];
  /** Why it failed, one line per failed check; empty on a pass. */
  failures: string[];
}

/** Passed out of total. */
export interface Rate {
  passed: number;
  total: number;
}

/** Pass rates of a set of scores. */
export interface Summary {
  overall: Rate;
  splits: Partial<Record<Split, Rate>>;
  layers: Record<Layer, Rate>;
  /** For each tag, the pass rate per value, values sorted. */
  byTag: Record<keyof CaseTags, { [value: string]: Rate }>;
}

/** Score one case's recorded calls; a write tool is one whose readOnlyHint is not true. */
export function scoreCase(
  evalCase: EvalCase,
  calls: readonly RecordedCall[],
  catalog: readonly CatalogTool[],
): CaseScore {
  throw new Error(`not implemented: scoreCase ${evalCase.id} with ${calls.length} calls over ${catalog.length} tools`);
}

/** Pass rates overall, per split, per layer and per tag value. */
export function summarize(scores: readonly CaseScore[]): Summary {
  throw new Error(`not implemented: summarize ${scores.length} scores`);
}

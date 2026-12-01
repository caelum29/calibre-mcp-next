// The tool-selection eval's report (#25): per mode, the pass rates per split, layer and tag value,
// each failure, and what the run cost in tokens and dollars. Markdown, for a PR comment or a file.
import type { ToolEvalRun } from "./run.mjs";

/** The run as a Markdown report. */
export function renderReport(run: ToolEvalRun): string {
  throw new Error(`not implemented: renderReport for ${run.model}`);
}

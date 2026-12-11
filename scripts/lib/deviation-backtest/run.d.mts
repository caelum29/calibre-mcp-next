// Types for run.mjs, so the TypeScript tests can import it without allowJs.
import type { RunReport } from "./report.mjs";
import type { PrRecord, Verdict } from "./score.mjs";

/** One PR's label file: each answer asked for, and the verdicts of the one that parsed. */
export interface LabelFile {
  pr: number;
  attempts: { problem?: string }[];
  verdicts?: Verdict[];
}

/** One model's run as the report reads it, from the extraction's `prs` and that model's label `files`. */
export function runReport(model: string, prs: readonly PrRecord[], files: readonly LabelFile[]): RunReport;

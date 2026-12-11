// Types for report.mjs, so the TypeScript tests can import it without allowJs.
import type { ItemSource } from "./body.mjs";
import type { Score } from "./score.mjs";

/** One classifier run over the PRs: its model, its score, and the PRs whose answer had to be asked again. */
export interface RunReport {
  model: string;
  score: Score;
  /** PRs whose first answer was malformed and was asked again. */
  retried: number[];
  /** PRs left with no valid answer, their items unlabelled. */
  failed: number[];
}

/** What the report prints: the scored run, an optional indicative one, and where the items' text came from. */
export interface ReportInput {
  scored: RunReport;
  indicative?: RunReport;
  sources: Record<ItemSource, number>;
}

/** The backtest's report as Markdown, for the issue comment. */
export function renderReport(input: ReportInput): string;

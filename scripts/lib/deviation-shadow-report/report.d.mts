// Types for report.mjs, so the TypeScript tests can import it without allowJs.
import type { Verdict } from "../deviation-backtest/score.mjs";

/** One version of a PR body and when it was written. */
export interface BodyVersion {
  editedAt: string;
  body: string;
}

/** One merged PR as the report reads it: its body versions oldest first, the final body last. */
export interface MergedPr {
  number: number;
  mergedAt: string;
  versions: BodyVersion[];
  /** Changed paths, both sides of a rename. */
  files: string[];
}

/** One `<N>.json` label file, from the CI job (`attempts` as a list) or a manual run (as a count). */
export interface LabelFile {
  pr: number;
  headSha: string;
  model: string;
  labelledAt: string;
  attempts: number | { ms?: number }[];
  verdicts: Verdict[] | null;
}

/** The live shadow's report as Markdown: the scored opus run, the indicative sonnet run and the verdict. */
export function shadowReport(input: { prs: MergedPr[]; opus: LabelFile[]; sonnet: LabelFile[]; now: Date }): string;

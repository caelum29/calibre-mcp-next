// Types for changed-lines.mjs, so the TypeScript tests can import it without allowJs.

/** Changed line ranges per file, `[start, end]` inclusive on the new side of the diff. */
export type ChangedLines = Record<string, [number, number][]>;

/** One mutant of a Stryker JSON report, as far as the survivor list reads it. */
export interface ReportMutant {
  mutatorName: string;
  replacement?: string;
  status: string;
  location: { start: { line: number; column: number } };
}

/** A mutant no test killed, on a line the branch changed. */
export interface Survivor {
  file: string;
  line: number;
  column: number;
  status: string;
  mutator: string;
  replacement?: string;
}

/** Each file's changed line ranges, `[start, end]` on the new side; a hunk that only deletes adds none. */
export function changedLines(diff: string): ChangedLines;

/** Stryker `--mutate` entries, one `file:start-end` per changed range. */
export function mutateTargets(changed: ChangedLines): string[];

/** The Survived and NoCoverage mutants of a Stryker JSON report that start on a changed line. */
export function survivorsOn(
  report: { files: Record<string, { mutants: ReportMutant[] }> },
  changed: ChangedLines,
): Survivor[];

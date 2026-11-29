// Types for changed-lines.mjs, so the TypeScript tests can import it without allowJs.

/** Changed line ranges per file, `[start, end]` inclusive on the new side of the diff. */
export type ChangedLines = Record<string, [number, number][]>;

/** One mutant of a Stryker JSON report, as far as the survivor list reads it. */
export interface ReportMutant {
  mutatorName: string;
  replacement?: string;
  status: string;
  location: { start: { line: number; column: number }; end: { line: number } };
}

/** A mutant no test killed, or one that timed out, on a line the branch changed. */
export interface Survivor {
  file: string;
  line: number;
  /** The mutant's last line; absent counts as `line`. */
  endLine?: number;
  column: number;
  status: string;
  mutator: string;
  replacement?: string;
}

/** Each file's changed line ranges, `[start, end]` on the new side; a hunk that only deletes adds none. */
export function changedLines(diff: string): ChangedLines;

/** Stryker `--mutate` entries, one `file:start-end` per changed range. */
export function mutateTargets(changed: ChangedLines): string[];

/** The Survived, NoCoverage and Timeout mutants of a Stryker JSON report that start on a changed line. */
export function survivorsOn(
  report: { files: Record<string, { mutants: ReportMutant[] }> },
  changed: ChangedLines,
): Survivor[];

/**
 * Stryker `--mutate` entries for the second run: one `file:line-end` per line holding a Timeout
 * mutant, reaching the last line of every survivor that starts there.
 */
export function recheckTargets(survivors: Survivor[]): string[];

/** The first run's survivors, with those on the re-checked lines replaced by the second run's. */
export function recheckedSurvivors(first: Survivor[], second: Survivor[]): Survivor[];

// Types for stryker-run.mjs, so the TypeScript tests can import it without allowJs.
import type { ChangedLines } from "./changed-lines.d.mts";

/** One Stryker run of `pnpm mutate`: its arguments and the lines its survivors section covers. */
export interface StrykerRun {
  args: string[];
  lines: ChangedLines;
}

/** The second run's per-mutant timeout: in #130, 60 s showed 9 of 13 Timeout mutants survived. */
export const RECHECK_TIMEOUT_MS: number;

/** The first run for `pnpm mutate <argv>`: the named files, or else the branch's lines; null when there are none. */
export function strykerArgs(argv: string[], branchLines: () => ChangedLines): StrykerRun | null;

/** The second run: only the `targets` lines, with a long timeout, and argv's other arguments. */
export function recheckArgs(targets: string[], argv: string[]): string[];

/** The names of the tests that failed Stryker's dry run, from its log. */
export function failedTests(log: string): string[];

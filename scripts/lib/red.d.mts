// Types for red.mjs, so the TypeScript tests can import it without allowJs.

/** What the command line asks for: the named test files (run `repeat` times), the base's totals, or a usage error. */
export type RedArgs =
  | { mode: "files"; files: string[]; repeat: number }
  | { mode: "count" }
  | { mode: "usage"; reason: string };

/** A vitest run's totals: test files, and tests passed, failed and skipped (skipped and todo). */
export interface VitestTotals {
  files: number;
  passed: number;
  failed: number;
  skipped: number;
}

/** One vitest run: each test file's result by its path relative to the run's root, and the totals. */
export interface VitestRun {
  files: Record<string, "failed" | "passed">;
  totals: VitestTotals;
}

/** The verdict on the named files: exit code 0 when each failed on the base in every run, else 1. */
export interface RedReport {
  code: 0 | 1;
  lines: string[];
}

/** Reads `pnpm red`'s arguments: `[--repeat <n>] <files…>` or `--count`. */
export function redArgs(argv: string[]): RedArgs;

/** Reads vitest's JSON reporter output; file paths become relative to `root`, the worktree vitest ran in. */
export function vitestRun(json: string, root: string): VitestRun;

/** One line per named file and a summary, from one or more runs of them against the base commit. */
export function redReport(input: { base: string; files: string[]; runs: VitestRun[] }): RedReport;

/** The `--count` line: the base commit and its totals. */
export function countLine(base: string, totals: VitestTotals): string;

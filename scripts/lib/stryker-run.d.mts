// Types for stryker-run.mjs, so the TypeScript tests can import it without allowJs.
import type { ChangedLines } from "./changed-lines.d.mts";
import type { TestLoadContext } from "./test-timeout.d.mts";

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

/** The machine's load and the caller's own settings: 1-minute load average, CPU count, env, `pnpm mutate` argv. */
export interface LoadContext extends TestLoadContext {
  argv: string[];
}

/** What `pnpm mutate` adds on a loaded machine: child env, Stryker arguments, and the line it prints. */
export interface LoadAwareRun {
  env: Record<string, string>;
  args: string[];
  line: string;
}

/** On a loaded machine, the env and args that raise the test and dry-run timeouts, and the line saying so; else null. */
export function loadAware(context: LoadContext): LoadAwareRun | null;

/** The line that explains a failed dry run instead of Stryker's stack: a timeout, the failed tests, or null. */
export function dryRunReport(log: string, stderr: string): string | null;

// Types for survivor-report.mjs, so the TypeScript tests can import it without allowJs.
import type { Survivor } from "./changed-lines.d.mts";

/** Where `pnpm mutate` writes the final survivor list. */
export const SURVIVORS_FILE: string;

/** How the Timeout re-run went: none was needed, it finished, or it failed. */
export type Recheck = "none" | "done" | "failed";

/** The one line that stands for the first run's list when its Timeout mutants (on `targets`) are re-run. */
export function recheckLine(survivors: Survivor[], targets: string[], seconds: number): string;

/** The final survivor list: what `pnpm mutate` prints (with the survivor rule when one survived), and the file text (the list alone). */
export function survivorReport(survivors: Survivor[], recheck: Recheck): { stdout: string; file: string };

// Types for szz-report.mjs, so the TypeScript tests can import it without allowJs.
import type { DeviationWeeks, Report } from "./szz.mjs";

/** SZZ's limits, one line each. */
export const LIMITS: string[];

/** The report as Markdown; `range` names the history it covers. */
export function markdownReport(report: Report & { range: string; deviations: DeviationWeeks }): string;

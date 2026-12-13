// Types for szz-report.mjs, so the TypeScript tests can import it without allowJs.
import type { DeviationWeeks, Report } from "./szz.mjs";

/** The report as Markdown; `range` names the history it covers. */
export function markdownReport(report: Report & { range: string; deviations: DeviationWeeks }): string;

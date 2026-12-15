// The query-accuracy section of the tool-eval report (#469): per mode, each case's success, tool
// calls and characters, their sums, and why a case failed. No combined score: runs compare by
// success, then calls, then characters.
import type { AccuracyModeRun, AccuracyRun } from "./run.mjs";

/** One mode's section, its title naming the mode as the tool-selection sections do. */
function modeSection(run: AccuracyRun, mode: AccuracyModeRun, modeName: string): string[] {
  const rows = mode.scores.map((s) => `| ${s.caseId} | ${s.success ? "yes" : "no"} | ${s.calls} | ${s.characters} |`);
  const { totals } = mode;
  const failures = mode.scores.flatMap((s) => (s.failure === undefined ? [] : [`- ${s.caseId}: ${s.failure}`]));
  return [
    `## Query accuracy: ${modeName}`,
    "",
    `Dataset ${run.datasetVersion}, ${run.caseCount} cases. Runs compare by success, then tool calls, then characters.`,
    "",
    "| case | success | tool calls | characters |",
    "| --- | --- | --- | --- |",
    ...rows,
    `| total | ${totals.succeeded}/${totals.total} | ${totals.calls} | ${totals.characters} |`,
    "",
    ...(failures.length === 0 ? ["No failures."] : ["Failures:", "", ...failures]),
    "",
  ];
}

/** Every mode's query-accuracy section; none when the run had no such cases. */
export function accuracySections(run: AccuracyRun | undefined, modeName: (mode: AccuracyModeRun) => string): string[] {
  return run === undefined ? [] : run.modes.flatMap((mode) => modeSection(run, mode, modeName(mode)));
}

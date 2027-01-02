// The query-accuracy section of the tool-eval report (#469): per mode, each case's success, tool
// calls and characters, their sums, and why a case failed. No combined score: runs compare by
// success, then calls, then characters.
import { totalByTool, type ToolCharacters } from "./detail-score.mjs";
import type { AccuracyModeRun, AccuracyRun, DetailModeRun, DetailRun, JourneyModeRun, JourneyRun } from "./run.mjs";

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

const perTool = (byTool: readonly ToolCharacters[]): string =>
  byTool.length === 0 ? "—" : byTool.map(({ tool, characters }) => `${tool} ${characters}`).join(", ");

/** One mode's detail section (#660): the Book-set table with the characters per tool name added. */
function detailSection(run: DetailRun, mode: DetailModeRun, modeName: string): string[] {
  const rows = mode.scores.map(
    (s) => `| ${s.caseId} | ${s.success ? "yes" : "no"} | ${s.calls} | ${s.characters} | ${perTool(s.byTool)} |`,
  );
  const { totals } = mode;
  const failures = mode.scores.flatMap((s) => (s.failure === undefined ? [] : [`- ${s.caseId}: ${s.failure}`]));
  return [
    `## Query accuracy, detail: ${modeName}`,
    "",
    `Dataset ${run.datasetVersion}, ${run.caseCount} cases. Outside the tool-selection pass rate and the Book-set totals. Success: the final answer text holds every expected fact.`,
    "",
    "| case | success | tool calls | characters | characters per tool |",
    "| --- | --- | --- | --- | --- |",
    ...rows,
    `| total | ${totals.succeeded}/${totals.total} | ${totals.calls} | ${totals.characters} | ${perTool(totalByTool(mode.scores))} |`,
    "",
    ...(failures.length === 0 ? ["No failures."] : ["Failures:", "", ...failures]),
    "",
  ];
}

/** Every mode's detail section; none when the run had no detail cases. */
export function detailSections(run: DetailRun | undefined, modeName: (mode: DetailModeRun) => string): string[] {
  return run === undefined ? [] : run.modes.flatMap((mode) => detailSection(run, mode, modeName(mode)));
}

/** One mode's journey section (#975): passes and medians per case, and what each failed run did. */
function journeySection(run: JourneyRun, mode: JourneyModeRun, modeName: string): string[] {
  const rows = mode.scores.map(
    (s) => `| ${s.caseId} | ${s.passes}/${s.runs} | ${s.calls} | ${s.budget} | ${s.characters} |`,
  );
  const { totals } = mode;
  const over = mode.scores.filter((s) => s.overBudget).map((s) => s.caseId);
  const failures = mode.scores.flatMap((s) => s.failures.map((failure) => `- ${s.caseId}, ${failure}`));
  return [
    `## Query accuracy, journeys: ${modeName}`,
    "",
    `Dataset ${run.datasetVersion}, ${run.caseCount} cases. A report, never a gate. A case counts when most of its runs pass; calls and characters are medians.`,
    "",
    "| case | passes | calls | budget | characters |",
    "| --- | --- | --- | --- | --- |",
    ...rows,
    `| total | ${totals.succeeded}/${totals.total} | ${totals.calls} | | ${totals.characters} |`,
    "",
    `Over budget: ${over.length === 0 ? "none" : over.join(", ")}.`,
    "",
    ...(failures.length === 0 ? ["No failures."] : ["Failed runs:", "", ...failures]),
    "",
  ];
}

/** Every mode's journey section; none when the run had no journey cases. */
export function journeySections(run: JourneyRun | undefined, modeName: (mode: JourneyModeRun) => string): string[] {
  return run === undefined ? [] : run.modes.flatMap((mode) => journeySection(run, mode, modeName(mode)));
}

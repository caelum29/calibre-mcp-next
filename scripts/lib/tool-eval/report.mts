// The tool-selection eval's report (#25): per mode, the pass rates per split, layer and tag value,
// each failure, and what the run cost in tokens and dollars. Markdown, for a PR comment or a file.
import type { Rate } from "./score.mjs";
import type { Mode, ModeRun, ToolEvalRun, Usage } from "./run.mjs";

const MODE_NAMES: Record<Mode, string> = {
  all: "all tools loaded",
  deferred: "deferred behind tool search",
};

const rate = (r: Rate | undefined): string => (r === undefined ? "0/0" : `${r.passed}/${r.total}`);
const percent = (r: Rate): string => (r.total === 0 ? "" : ` (${Math.round((r.passed / r.total) * 100)}%)`);

/** One mode's section: pass line, layers, tags and failures. */
function modeSection(run: ModeRun): string[] {
  const { summary } = run;
  const pass = `Pass: ${rate(summary.overall)}${percent(summary.overall)}`;
  const tags = Object.entries(summary.byTag).flatMap(([tag, values]) =>
    Object.entries(values).map(([value, r]) => `| ${tag} | ${value} | ${rate(r)} |`),
  );
  const failures = run.scores.flatMap((score) => score.failures.map((f) => `- ${score.caseId} (${score.split}): ${f}`));
  return [
    `## Mode: ${MODE_NAMES[run.mode]}`,
    "",
    `${pass} · dev ${rate(summary.splits.dev)} · holdout ${rate(summary.splits.holdout)}`,
    "",
    "| layer | pass |",
    "| --- | --- |",
    ...Object.entries(summary.layers).map(([layer, r]) => `| ${layer} | ${rate(r)} |`),
    "",
    "| tag | value | pass |",
    "| --- | --- | --- |",
    ...tags,
    "",
    ...(failures.length === 0 ? ["No failures."] : ["Failures:", "", ...failures]),
    "",
  ];
}

const dollars = (cost: number | undefined, model: string): string =>
  cost === undefined ? `no price for ${model}` : `$${cost.toFixed(4)}`;

const costRow = (label: string, usage: Usage, cost: string): string =>
  `| ${label} | ${usage.inputTokens} | ${usage.outputTokens} | ${usage.cacheReadTokens} | ${usage.cacheWriteTokens} | ${cost} |`;

/** The run as a Markdown report. */
export function renderReport(run: ToolEvalRun): string {
  return [
    `# Tool-selection eval: ${run.model}, dataset ${run.datasetVersion}, ${run.caseCount} cases`,
    "",
    ...run.modes.flatMap(modeSection),
    "## Cost",
    "",
    "| mode | input tokens | output tokens | cache read | cache write | USD |",
    "| --- | --- | --- | --- | --- | --- |",
    ...run.modes.map((m) => costRow(MODE_NAMES[m.mode], m.usage, dollars(m.costUsd, run.model))),
    costRow("total", run.usage, dollars(run.costUsd, run.model)),
    "",
  ].join("\n");
}

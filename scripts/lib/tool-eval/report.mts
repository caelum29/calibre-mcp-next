// The tool-selection eval's report (#25): per mode, the pass rates per split, layer and tag value,
// each failure, the query-accuracy sections (#469), and what the run cost in tokens and dollars.
// Markdown, for a PR comment or a file.
import { accuracySections, detailSections, journeySections } from "./accuracy-report.mjs";
import type { Rate } from "./score.mjs";
import type { Mode, ModeRun, PlayedCase, ToolEvalRun, ToolSearch, Usage } from "./run.mjs";

const MODE_NAMES: Record<Mode, string> = {
  all: "all tools loaded",
  deferred: "deferred behind tool search",
};

const rate = (r: Rate | undefined): string => (r === undefined ? "0/0" : `${r.passed}/${r.total}`);
const percent = (r: Rate): string => (r.total === 0 ? "" : ` (${Math.round((r.passed / r.total) * 100)}%)`);

/** One search: its query, and the tools that came back or why none did. */
function searchText({ query, tools, error, pending }: ToolSearch): string {
  if (pending !== undefined) return `search ${JSON.stringify(query)} (no result)`;
  const found = error === undefined ? `found ${tools.length === 0 ? "nothing" : tools.join(", ")}` : `failed: ${error}`;
  return `search ${JSON.stringify(query)} (${found})`;
}

/** The case's tool searches and client calls in the order they happened. */
function stepsText({ calls, searches }: PlayedCase): string {
  const searchesAt = (index: number) => searches.filter((s) => s.callsBefore === index).map(searchText);
  const steps = calls.flatMap((call, index) => [...searchesAt(index), call.tool]);
  return [...steps, ...searchesAt(calls.length)].join(" → ");
}

/** What a deferred-mode failure line adds: whether the model searched, what for and what came back. */
function searchNote(mode: Mode, score: PlayedCase): string {
  if (mode !== "deferred") return "";
  return score.searches.length === 0 ? "; no tool search" : `; steps: ${stepsText(score)}`;
}

const SAID_LIMIT = 200;

/** What a no-call failure adds: the model's text on one line, cut at SAID_LIMIT, so the cause can be read (#655). */
function saidNote({ calls, answer }: PlayedCase): string {
  const line = answer.replaceAll(/\s+/g, " ").trim();
  if (calls.length > 0 || line === "") return "";
  const shown = line.length > SAID_LIMIT ? `${line.slice(0, SAID_LIMIT)}…` : line;
  return `; model said: ${JSON.stringify(shown)}`;
}

const VALUE_LIMIT = 100;

/** A call with its arguments as JSON, each long value cut so the names after it still show. */
function callText({ tool, arguments: args }: PlayedCase["calls"][number]): string {
  const fields = Object.entries(args).map(([name, value]) => {
    const json = JSON.stringify(value);
    return `${JSON.stringify(name)}:${json.length > VALUE_LIMIT ? `${json.slice(0, VALUE_LIMIT)}…` : json}`;
  });
  return `${tool} {${fields.join(",")}}`;
}

/** What a failure line adds: each call's arguments, so a wrong or missing one can be read (#895). */
function argumentsNote({ calls }: PlayedCase): string {
  return calls.length === 0 ? "" : `; arguments: ${calls.map(callText).join(" → ")}`;
}

/** The passed cases that searched; a failed case shows its searches on its failure line. */
function passedSearches(scores: readonly PlayedCase[]): string[] {
  const searched = scores.filter((score) => score.pass && score.searches.length > 0);
  if (searched.length === 0) return [];
  const lines = searched.map((score) => `- ${score.caseId} (${score.split}): ${stepsText(score)}`);
  return ["Tool searches in passed cases:", "", ...lines, ""];
}

/** One mode's section: pass line, layers, tags, failures and tool searches. */
function modeSection(run: ModeRun): string[] {
  const { summary } = run;
  const pass = `Pass: ${rate(summary.overall)}${percent(summary.overall)}`;
  const tags = Object.entries(summary.byTag).flatMap(([tag, values]) =>
    Object.entries(values).map(([value, r]) => `| ${tag} | ${value} | ${rate(r)} |`),
  );
  const failures = run.scores.flatMap((score) =>
    score.failures.map(
      (f) =>
        `- ${score.caseId} (${score.split}): ${f}${searchNote(run.mode, score)}${argumentsNote(score)}${saidNote(score)}`,
    ),
  );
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
    ...passedSearches(run.scores),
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
    ...accuracySections(run.accuracy, (m) => MODE_NAMES[m.mode]),
    ...detailSections(run.detail, (m) => MODE_NAMES[m.mode]),
    ...journeySections(run.journeys, (m) => MODE_NAMES[m.mode]),
    "## Cost",
    "",
    "| mode | input tokens | output tokens | cache read | cache write | USD |",
    "| --- | --- | --- | --- | --- | --- |",
    ...run.modes.map((m) => costRow(MODE_NAMES[m.mode], m.usage, dollars(m.costUsd, run.model))),
    ...(run.accuracy?.modes ?? []).map((m) =>
      costRow(`query accuracy, ${MODE_NAMES[m.mode]}`, m.usage, dollars(m.costUsd, run.model)),
    ),
    ...(run.detail?.modes ?? []).map((m) =>
      costRow(`query accuracy detail, ${MODE_NAMES[m.mode]}`, m.usage, dollars(m.costUsd, run.model)),
    ),
    ...(run.journeys?.modes ?? []).map((m) =>
      costRow(`query accuracy journeys, ${MODE_NAMES[m.mode]}`, m.usage, dollars(m.costUsd, run.model)),
    ),
    costRow("total", run.usage, dollars(run.costUsd, run.model)),
    "",
  ].join("\n");
}

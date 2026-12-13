// The Deviation backtest's report (#587): Markdown for the issue comment, PASS or FAIL against decision 6,
// the dangerous cell listed, Frozen-test labels marked not scored and a sonnet run marked indicative.
import { SHARE_BAR } from "./score.mjs";

/** A share as a percentage with one decimal. */
export const percent = (share) => `${(share * 100).toFixed(1)}%`;
/** PR numbers as `#1, #2`, or `none`. */
export const prList = (numbers) => (numbers.length === 0 ? "none" : numbers.map((n) => `#${n}`).join(", "));
const plural = (n, word) => `${n} ${word}${n === 1 ? "" : "s"}`;

/** The lines that decide decision 6, and Artem's load. */
function summary({ score }) {
  const { overridden, prs } = score;
  return [
    `**${score.pass ? "PASS" : "FAIL"}** against decision 6.`,
    "",
    `- Overridden Deviations labelled critical: ${overridden.critical} of ${overridden.total}`,
    `- Critical labels on the PRs no hard trigger reaches: ${prs.criticalUntriggered} of ${prs.untriggered} (${percent(prs.share)}; the bar is ${SHARE_BAR * 100}%)`,
    `- Artem's total load: ${prs.load} of ${prs.total} PRs (${prs.triggered} with a hard trigger, ${prs.criticalUntriggered} classifier-critical)`,
  ];
}

/** A listed Deviation: its decision, and the verdict when there is one. */
export function itemLine({ pr, item, decision, label, rule, why }) {
  const verdict = label === undefined ? "no verdict" : `labelled ${label} by \`${rule}\`: ${why}`;
  return `- #${pr} ${item}: decided "${decision}", ${verdict}`;
}

const listOrNone = (items) => (items.length === 0 ? ["none"] : items.map(itemLine));

/** Deviations by label against Artem's decision, then the dangerous cell and the unreadable decisions. */
function perDeviation({ score }) {
  const { cells, total } = score.deviations;
  const row = (label) => `| ${label} | ${cells[label].accepted} | ${cells[label].overridden} |`;
  return [
    `## Per Deviation (${total})`,
    "",
    "| Label | Accepted | Overridden |",
    "| --- | --- | --- |",
    row("critical"),
    row("routine"),
    row("unlabelled"),
    "",
    "### Routine but overridden (the dangerous cell)",
    "",
    ...listOrNone(score.dangerous),
    "",
    "### Decisions the parser could not read (counted as overrides)",
    "",
    ...listOrNone(score.unreadable),
    "",
    "### Rules behind the labels",
    "",
    "| Rule | Label | Accepted | Overridden |",
    "| --- | --- | --- | --- |",
    ...score.rules.map(
      ({ rule, label, accepted, overridden }) => `| \`${rule}\` | ${label} | ${accepted} | ${overridden} |`,
    ),
  ];
}

/** PR counts, the share against the bar, and Artem's load on its own line. */
function perPr({ score }) {
  const { prs } = score;
  return [
    "## Per PR",
    "",
    "| PRs | Count |",
    "| --- | --- |",
    `| All | ${prs.total} |`,
    `| With a hard trigger | ${prs.triggered} |`,
    `| No hard trigger | ${prs.untriggered} |`,
    `| Classifier-critical among those | ${prs.criticalUntriggered} (${percent(prs.share)}) |`,
    "",
    `Artem's total load: ${prs.load} of ${prs.total} PRs.`,
  ];
}

/** Overrides by the closing ticket's triage label. */
function byTicket({ score }) {
  const rows = Object.entries(score.overridesByTicket).map(
    ([ticket, { prs, overrides }]) => `| ${ticket} | ${prs} | ${overrides} |`,
  );
  return [
    "## Overrides by the closing ticket's label",
    "",
    "| Label | PRs | Overrides |",
    "| --- | --- | --- |",
    ...rows,
  ];
}

/** Frozen-test labels by kind, reported and not scored. */
function frozen({ score }) {
  const { total, rows, unlabelled } = score.frozen;
  return [
    "## Frozen-test exception items (not scored, decision 7)",
    "",
    `${plural(total, "item")}; kinds: 1 moved word for word, 2 a bug in the test, 3 adapted, 4 the criterion's meaning changed.`,
    "",
    "| frozenKind | Routine | Critical |",
    "| --- | --- | --- |",
    ...rows.map(({ frozenKind, routine, critical }) => `| ${frozenKind} | ${routine} | ${critical} |`),
    "",
    `Unlabelled: ${unlabelled}.`,
  ];
}

/** How the run went: retries after a malformed answer and PRs left with none. */
const runLines = ({ model, retried, failed }) => [
  `- Model: ${model}`,
  `- Runs retried after a malformed answer: ${prList(retried)}`,
  `- Runs with no valid answer (items unlabelled, PR sent to Artem): ${prList(failed)}`,
];

/** The limits, one line each. */
const limits = (sources) => [
  "## Limits",
  "",
  "- Diffs include commits made after an override.",
  "- A diff can carry a decision the PR wrote into code or docs, such as a comment that quotes Artem.",
  "- The window is one week of one repo.",
  `- Bodies edited after a decision: ${plural(sources.stripped, "PR")} had no version before Artem's first decision, so ${sources.stripped === 1 ? "its" : "their"} decision lines were stripped from the final body.`,
  "- Frozen-test items always come from the final body with the approval stripped: guard-git wants the approval when the PR opens.",
];

/** The backtest's report as Markdown, for the issue comment. */
export function renderReport({ scored, indicative, sources }) {
  const sections = [
    ["# Deviation classifier backtest (#587)", "", ...summary(scored), "", ...runLines(scored)],
    perDeviation(scored),
    perPr(scored),
    byTicket(scored),
    frozen(scored),
  ];
  if (indicative !== undefined) {
    sections.push([
      `## ${indicative.model} run (indicative only, decision 8)`,
      "",
      ...summary(indicative),
      "",
      ...runLines(indicative),
      "",
      "### Routine but overridden",
      "",
      ...listOrNone(indicative.score.dangerous),
    ]);
  }
  sections.push(limits(sources));
  return `${sections.map((lines) => lines.join("\n")).join("\n\n")}\n`;
}

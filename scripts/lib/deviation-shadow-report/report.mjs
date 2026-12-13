// The live Deviation shadow's report (#599): scores the labels of merged PRs against the exit rule of #590.
// It prints a verdict and acts on nothing; a PR with an undecided item is only counted, never shown.
import { itemLine, percent, prList } from "../deviation-backtest/report.mjs";
import { SHARE_BAR } from "../deviation-backtest/score.mjs";
import { OVERRIDES_NEEDED, scoreRun, WINDOW_DAYS, WINDOW_START, windowOf } from "./score.mjs";

const RECALL_BAR = 0.9;

const utc = (at) => `${new Date(at).toISOString().slice(0, 16).replace("T", " ")} UTC`;
const listOrNone = (lines) => (lines.length === 0 ? ["none"] : lines);

/** The exit rule of #590 over a scored run. */
function verdictOf({ score }, complete) {
  const { critical, total } = score.overridden;
  if (!complete) return "window not complete";
  if (total > 0 && critical / total < RECALL_BAR) return "no live merge";
  if (total < OVERRIDES_NEEDED) {
    return `not passed: ${total} overridden Deviations, a pass needs at least ${OVERRIDES_NEEDED}`;
  }
  if (score.prs.share > SHARE_BAR) return "tune `D-OPEN`/`D-DETAIL`, then a new window";
  return "PASS";
}

/** Recall, share, load and the PRs behind them. */
function summary({ score, counted, unlabelled }) {
  const { overridden, prs } = score;
  const recall = overridden.total === 0 ? "n/a" : percent(overridden.critical / overridden.total);
  return [
    `- Overridden Deviations labelled critical: ${overridden.critical} of ${overridden.total} (${recall}; the bar is ${RECALL_BAR * 100}%, with at least ${OVERRIDES_NEEDED} overrides)`,
    `- Critical labels on the PRs no hard trigger reaches: ${prs.criticalUntriggered} of ${prs.untriggered} (${percent(prs.share)}; the bar is ${SHARE_BAR * 100}%)`,
    `- Artem's total load: ${prs.load} of ${prs.total} PRs (${prs.triggered} with a hard trigger, ${prs.criticalUntriggered} classifier-critical)`,
    `- PRs counted: ${prList(counted)}`,
    `- PRs with items but no label: ${prList(unlabelled)}`,
  ];
}

const frozenLine = ({ pr, item, classifier, artem }) =>
  `- #${pr} ${item}: classifier ${classifier === undefined ? "gave no verdict" : `kind ${classifier}`}, Artem ${artem === undefined ? "gave no kind" : `kind ${artem}`}`;

/** The misses and the Frozen-test kinds of one run. */
const details = ({ score, frozen }) => [
  "",
  "### Overridden but not labelled critical",
  "",
  ...listOrNone(score.dangerous.map(itemLine)),
  "",
  "### Frozen-test exception items (not scored)",
  "",
  ...listOrNone(frozen.map(frozenLine)),
];

/** The live shadow's report as Markdown: the scored opus run, the indicative sonnet run and the verdict. */
export function shadowReport({ prs, opus, sonnet, now }) {
  const window = windowOf(prs, now);
  const scored = scoreRun(window.decided, opus);
  const end = window.complete ? utc(window.end) : "open";
  const lines = [
    "# Deviation shadow (#590)",
    "",
    `**${verdictOf(scored, window.complete)}**`,
    "",
    `- Window: ${utc(WINDOW_START)} to ${end}, day ${window.day} of ${WINDOW_DAYS}`,
    ...summary(scored),
    `- Pending: ${window.pending}`,
    ...details(scored),
  ];
  if (sonnet.length > 0) {
    const indicative = scoreRun(window.decided, sonnet);
    lines.push("", "## sonnet run (indicative only)", "", ...summary(indicative), ...details(indicative));
  }
  return `${lines.join("\n")}\n`;
}

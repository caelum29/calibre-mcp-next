// The Deviation backtest's report (#587): Markdown for the issue comment, PASS or FAIL against decision 6,
// the dangerous cell listed, Frozen-test labels marked not scored and a sonnet run marked indicative.
import { describe, expect, it } from "vitest";
import { renderReport, type RunReport } from "../../../scripts/lib/deviation-backtest/report.mjs";
import { score, type PrRecord, type Verdict } from "../../../scripts/lib/deviation-backtest/score.mjs";

const PRS: PrRecord[] = [
  {
    number: 552,
    triggers: [],
    ticket: "afk",
    items: [{ id: "D1", section: "deviation", decision: "(b), raise the cap to 70,000." }],
  },
  { number: 553, triggers: [], ticket: "hitl", items: [{ id: "D1", section: "deviation", decision: "(a)." }] },
  {
    number: 554,
    triggers: ["Frozen-test exception"],
    ticket: "afk",
    items: [{ id: "F1", section: "frozen", decision: "frozen ok" }],
  },
  // PRs with no item, such as dependency bumps, keep the share under the bar
  ...[555, 556, 557, 558].map((number): PrRecord => ({ number, triggers: [], ticket: "none", items: [] })),
];

const verdict = (item: string, label: Verdict["label"], rule: string): Verdict => ({
  item,
  kind: "deviation",
  label,
  rule,
  why: "the catalog cap goes up with no source",
});

function run(model: string, d552: Verdict["label"]): RunReport {
  const verdicts = new Map<number, Verdict[]>([
    [552, [verdict("D1", d552, d552 === "critical" ? "D-OPEN" : "D-REUSE")]],
    [553, [verdict("D1", "routine", "D-REUSE")]],
    [554, [{ item: "F1", kind: "frozen", frozenKind: 4, label: "critical", rule: "F-K4", why: "weaker" }]],
  ]);
  return { model, score: score(PRS, verdicts), retried: [553], failed: [] };
}

const SOURCES = { "before-decisions": 1, stripped: 1, none: 1 };

describe("renderReport (#587)", () => {
  it("states PASS when every override is critical and the share stays under the bar", () => {
    expect(renderReport({ scored: run("opus", "critical"), sources: SOURCES })).toContain(
      "**PASS** against decision 6",
    );
  });

  it("states FAIL and lists the routine-but-overridden Deviation with its decision and the classifier's reason", () => {
    const report = renderReport({ scored: run("opus", "routine"), sources: SOURCES });
    expect(report).toContain("**FAIL** against decision 6");
    expect(report).toContain(
      '- #552 D1: decided "(b), raise the cap to 70,000.", labelled routine by `D-REUSE`: the catalog cap goes up with no source',
    );
  });

  it("prints the share against the bar and Artem's total load on lines of their own", () => {
    const report = renderReport({ scored: run("opus", "critical"), sources: SOURCES });
    expect(report).toContain("- Critical labels on the PRs no hard trigger reaches: 1 of 6 (16.7%; the bar is 30%)");
    expect(report).toContain("- Artem's total load: 2 of 7 PRs (1 with a hard trigger, 1 classifier-critical)");
  });

  it("marks the Frozen-test labels as not scored", () => {
    expect(renderReport({ scored: run("opus", "critical"), sources: SOURCES })).toContain(
      "## Frozen-test exception items (not scored, decision 7)",
    );
  });

  it("prints a sonnet run in its own section marked indicative, and no such section without one", () => {
    const withSonnet = renderReport({
      scored: run("opus", "critical"),
      indicative: run("sonnet", "routine"),
      sources: SOURCES,
    });
    expect(withSonnet).toContain("## sonnet run (indicative only, decision 8)");
    expect(renderReport({ scored: run("opus", "critical"), sources: SOURCES })).not.toContain("indicative");
  });

  it("names the PRs whose run was retried, and the limits, one line each", () => {
    const report = renderReport({ scored: run("opus", "critical"), sources: SOURCES });
    expect(report).toContain("- Runs retried after a malformed answer: #553");
    expect(report).toContain("- Diffs include commits made after an override.");
    expect(report).toContain("- The window is one week of one repo.");
    expect(report).toContain(
      "- A diff can carry a decision the PR wrote into code or docs, such as a comment that quotes Artem.",
    );
    expect(report).toContain(
      "- Bodies edited after a decision: 1 PR had no version before Artem's first decision, so its decision lines were stripped from the final body.",
    );
  });
});

describe("renderReport: the rules behind the labels (#587)", () => {
  it("prints a row per rule with its accepted and overridden Deviations", () => {
    const report = renderReport({ scored: run("opus", "critical"), sources: SOURCES });
    expect(report).toContain("| `D-OPEN` | critical | 0 | 1 |");
    expect(report).toContain("| `D-REUSE` | routine | 1 | 0 |");
  });
});

const wholeVerdicts = (d552: Verdict["label"]): Map<number, Verdict[]> =>
  new Map<number, Verdict[]>([
    [552, [{ item: "D1", kind: "deviation", label: d552, rule: "D-OPEN", why: "no source" }]],
    [553, [{ item: "D1", kind: "deviation", label: "critical", rule: "G-DOUBT", why: "vague" }]],
    [554, [{ item: "F1", kind: "frozen", frozenKind: 4, label: "critical", rule: "F-K4", why: "weaker" }]],
  ]);

describe("renderReport: the whole report (#587)", () => {
  const prs: PrRecord[] = [
    {
      number: 552,
      triggers: [],
      ticket: "afk",
      items: [{ id: "D1", section: "deviation", decision: "(b), raise the cap to 70,000." }],
    },
    { number: 553, triggers: [], ticket: "hitl", items: [{ id: "D1", section: "deviation", decision: "???" }] },
    {
      number: 554,
      triggers: ["Frozen-test exception"],
      ticket: "afk",
      items: [{ id: "F1", section: "frozen", decision: "frozen ok" }],
    },
  ];

  it("prints every section in order, the indicative run before the limits", () => {
    const scored: RunReport = {
      model: "opus",
      score: score(prs, wholeVerdicts("critical")),
      retried: [553],
      failed: [],
    };
    const indicative: RunReport = {
      model: "sonnet",
      score: score(prs, wholeVerdicts("routine")),
      retried: [],
      failed: [],
    };
    const sources = { "before-decisions": 1, stripped: 2, none: 0 };
    expect(renderReport({ scored, indicative, sources })).toBe(
      [
        "# Deviation classifier backtest (#587)",
        "",
        "**FAIL** against decision 6.",
        "",
        "- Overridden Deviations labelled critical: 2 of 2",
        "- Critical labels on the PRs no hard trigger reaches: 2 of 2 (100.0%; the bar is 30%)",
        "- Artem's total load: 3 of 3 PRs (1 with a hard trigger, 2 classifier-critical)",
        "",
        "- Model: opus",
        "- Runs retried after a malformed answer: #553",
        "- Runs with no valid answer (items unlabelled, PR sent to Artem): none",
        "",
        "## Per Deviation (2)",
        "",
        "| Label | Accepted | Overridden |",
        "| --- | --- | --- |",
        "| critical | 0 | 2 |",
        "| routine | 0 | 0 |",
        "| unlabelled | 0 | 0 |",
        "",
        "### Routine but overridden (the dangerous cell)",
        "",
        "none",
        "",
        "### Decisions the parser could not read (counted as overrides)",
        "",
        '- #553 D1: decided "???", labelled critical by `G-DOUBT`: vague',
        "",
        "### Rules behind the labels",
        "",
        "| Rule | Label | Accepted | Overridden |",
        "| --- | --- | --- | --- |",
        "| `D-OPEN` | critical | 0 | 1 |",
        "| `G-DOUBT` | critical | 0 | 1 |",
        "",
        "## Per PR",
        "",
        "| PRs | Count |",
        "| --- | --- |",
        "| All | 3 |",
        "| With a hard trigger | 1 |",
        "| No hard trigger | 2 |",
        "| Classifier-critical among those | 2 (100.0%) |",
        "",
        "Artem's total load: 3 of 3 PRs.",
        "",
        "## Overrides by the closing ticket's label",
        "",
        "| Label | PRs | Overrides |",
        "| --- | --- | --- |",
        "| afk | 1 | 1 |",
        "| hitl | 1 | 1 |",
        "| none | 0 | 0 |",
        "",
        "## Frozen-test exception items (not scored, decision 7)",
        "",
        "1 item; kinds: 1 moved word for word, 2 a bug in the test, 3 adapted, 4 the criterion's meaning changed.",
        "",
        "| frozenKind | Routine | Critical |",
        "| --- | --- | --- |",
        "| 4 | 0 | 1 |",
        "",
        "Unlabelled: 0.",
        "",
        "## sonnet run (indicative only, decision 8)",
        "",
        "**FAIL** against decision 6.",
        "",
        "- Overridden Deviations labelled critical: 1 of 2",
        "- Critical labels on the PRs no hard trigger reaches: 1 of 2 (50.0%; the bar is 30%)",
        "- Artem's total load: 2 of 3 PRs (1 with a hard trigger, 1 classifier-critical)",
        "",
        "- Model: sonnet",
        "- Runs retried after a malformed answer: none",
        "- Runs with no valid answer (items unlabelled, PR sent to Artem): none",
        "",
        "### Routine but overridden",
        "",
        '- #552 D1: decided "(b), raise the cap to 70,000.", labelled routine by `D-OPEN`: no source',
        "",
        "## Limits",
        "",
        "- Diffs include commits made after an override.",
        "- A diff can carry a decision the PR wrote into code or docs, such as a comment that quotes Artem.",
        "- The window is one week of one repo.",
        "- Bodies edited after a decision: 2 PRs had no version before Artem's first decision, so their decision lines were stripped from the final body.",
        "- Frozen-test items always come from the final body with the approval stripped: guard-git wants the approval when the PR opens.",
        "",
      ].join("\n"),
    );
  });
});

describe("renderReport: lists of PRs and Deviations without a verdict (#587)", () => {
  it("joins several retried PRs with commas and says when a dangerous Deviation has no verdict", () => {
    const missing = score(
      [{ number: 7, triggers: [], ticket: "afk", items: [{ id: "D1", section: "deviation", decision: "(b)" }] }],
      new Map(),
    );
    const report = renderReport({
      scored: { model: "opus", score: missing, retried: [5, 6], failed: [7] },
      sources: SOURCES,
    });
    expect(report).toContain("- Runs retried after a malformed answer: #5, #6");
    expect(report).toContain('- #7 D1: decided "(b)", no verdict');
  });
});

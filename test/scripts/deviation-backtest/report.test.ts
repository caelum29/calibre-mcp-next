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

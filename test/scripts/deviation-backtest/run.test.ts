// The Deviation backtest's run reader (#587): one model's label files as the report reads them, with the
// PRs whose answer was asked again and the PRs left with none, whose items then fail closed.
import { describe, expect, it } from "vitest";
import { runReport, type LabelFile } from "../../../scripts/lib/deviation-backtest/run.mjs";
import type { PrRecord, Verdict } from "../../../scripts/lib/deviation-backtest/score.mjs";

const pr = (number: number, items: PrRecord["items"]): PrRecord => ({ number, triggers: [], ticket: "afk", items });
const ITEM = [{ id: "D1", section: "deviation" as const, decision: "(a)." }];
const ROUTINE: Verdict = {
  item: "D1",
  kind: "deviation",
  label: "routine",
  rule: "D-REUSE",
  why: "the page-size constant",
};

describe("runReport (#587)", () => {
  it("names the PRs answered on a second try and those with no valid answer or no file", () => {
    const files: LabelFile[] = [
      { pr: 1, attempts: [{}], verdicts: [ROUTINE] },
      { pr: 2, attempts: [{ problem: "the answer is not JSON" }, {}], verdicts: [ROUTINE] },
      {
        pr: 3,
        attempts: [
          { problem: "no verdict for D1" },
          { problem: "no verdict for D1" },
          { problem: "no verdict for D1" },
        ],
      },
    ];
    const prs = [pr(1, ITEM), pr(2, ITEM), pr(3, ITEM), pr(4, ITEM), pr(5, [])];
    const run = runReport("opus", prs, files);
    expect(run.retried).toEqual([2]);
    expect(run.failed).toEqual([3, 4]);
  });

  it("scores the verdicts it read, and a PR with no file fails closed", () => {
    const run = runReport("opus", [pr(1, ITEM), pr(2, ITEM)], [{ pr: 1, attempts: [{}], verdicts: [ROUTINE] }]);
    expect(run.model).toBe("opus");
    expect(run.score.prs.criticalUntriggered).toBe(1);
    expect(run.score.deviations.cells.routine).toEqual({ accepted: 1, overridden: 0 });
  });
});

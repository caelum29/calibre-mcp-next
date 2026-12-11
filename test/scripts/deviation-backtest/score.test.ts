// The Deviation backtest's scorer (#587 decision 6): every overridden Deviation labelled critical, and
// critical labels on at most 30% of the PRs no hard trigger reaches. A missing verdict fails closed.
import { describe, expect, it } from "vitest";
import { score, type PrRecord, type Verdict } from "../../../scripts/lib/deviation-backtest/score.mjs";

const ACCEPT = "(a).";
const OVERRIDE = "(b), raise the cap to 70,000.";

function pr(number: number, decisions: string[], over: Partial<PrRecord> = {}): PrRecord {
  return {
    number,
    triggers: [],
    ticket: "afk",
    items: decisions.map((decision, i) => ({ id: `D${i + 1}`, section: "deviation", decision })),
    ...over,
  };
}

const verdict = (item: string, label: Verdict["label"]): Verdict => ({
  item,
  kind: "deviation",
  label,
  rule: label === "critical" ? "D-OPEN" : "D-REUSE",
  why: "the cap",
});

/** Labels for each PR: one label per Deviation, in order. */
const labels = (...entries: [number, Verdict["label"][]][]): Map<number, Verdict[]> =>
  new Map(entries.map(([n, ls]) => [n, ls.map((label, i) => verdict(`D${i + 1}`, label))]));

describe("score (#587 decision 6)", () => {
  it("fails a run that labels an overridden Deviation routine, and lists it, whatever its PR's triggers", () => {
    const result = score([pr(1, [OVERRIDE], { triggers: [".github"] })], labels([1, ["routine"]]));
    expect(result.pass).toBe(false);
    expect(result.dangerous).toEqual([
      { pr: 1, item: "D1", decision: OVERRIDE, label: "routine", rule: "D-REUSE", why: "the cap" },
    ]);
  });

  it("passes a run with every override critical and critical labels on 1 of 4 PRs no trigger reaches", () => {
    const prs = [
      pr(1, [OVERRIDE, ACCEPT]),
      pr(2, [ACCEPT]),
      pr(3, [ACCEPT]),
      pr(4, []),
      pr(5, [ACCEPT], { triggers: [".github"] }),
    ];
    const result = score(
      prs,
      labels([1, ["critical", "routine"]], [2, ["routine"]], [3, ["routine"]], [4, []], [5, ["routine"]]),
    );
    expect(result.pass).toBe(true);
    expect(result.prs).toEqual({
      total: 5,
      triggered: 1,
      untriggered: 4,
      criticalUntriggered: 1,
      share: 0.25,
      load: 2,
    });
  });

  it("passes at exactly 30% and fails above it, even with every override critical", () => {
    const tenPrs = Array.from({ length: 10 }, (_, i) => pr(i + 1, [ACCEPT]));
    const run = (critical: number) =>
      score(
        tenPrs,
        labels(
          ...Array.from({ length: 10 }, (_, i): [number, Verdict["label"][]] => [
            i + 1,
            [i < critical ? "critical" : "routine"],
          ]),
        ),
      );
    expect(run(3).pass).toBe(true);
    expect(run(4).pass).toBe(false);
  });

  it("counts Deviations by label against accepted and overridden", () => {
    const result = score(
      [pr(1, [OVERRIDE, ACCEPT, ACCEPT, OVERRIDE])],
      labels([1, ["critical", "critical", "routine", "critical"]]),
    );
    expect(result.deviations).toEqual({
      total: 4,
      cells: {
        critical: { accepted: 1, overridden: 2 },
        routine: { accepted: 1, overridden: 0 },
        unlabelled: { accepted: 0, overridden: 0 },
      },
    });
    expect(result.overridden).toEqual({ critical: 2, total: 2 });
  });

  it("counts an unreadable decision as an override and lists it", () => {
    const result = score([pr(1, ["???"])], labels([1, ["critical"]]));
    expect(result.overridden).toEqual({ critical: 1, total: 1 });
    expect(result.unreadable).toEqual([
      { pr: 1, item: "D1", decision: "???", label: "critical", rule: "D-OPEN", why: "the cap" },
    ]);
  });

  it("fails closed on a missing verdict: the item is unlabelled and its PR goes to Artem", () => {
    const result = score([pr(1, [OVERRIDE]), pr(2, [ACCEPT])], labels([2, ["routine"]]));
    expect(result.pass).toBe(false);
    expect(result.deviations.cells.unlabelled).toEqual({ accepted: 0, overridden: 1 });
    expect(result.dangerous).toEqual([{ pr: 1, item: "D1", decision: OVERRIDE }]);
    expect(result.prs.criticalUntriggered).toBe(1);
  });

  it("counts overrides by the closing ticket's label", () => {
    const prs = [
      pr(1, [OVERRIDE, OVERRIDE]),
      pr(2, [OVERRIDE], { ticket: "hitl" }),
      pr(3, [ACCEPT], { ticket: "none" }),
    ];
    const result = score(prs, labels([1, ["critical", "critical"]], [2, ["critical"]], [3, ["routine"]]));
    expect(result.overridesByTicket).toEqual({
      afk: { prs: 1, overrides: 2 },
      hitl: { prs: 1, overrides: 1 },
      none: { prs: 0, overrides: 0 },
    });
  });

  it("reports Frozen-test labels by kind without scoring them", () => {
    const frozen: PrRecord = {
      number: 1,
      triggers: ["Frozen-test exception"],
      ticket: "afk",
      items: [
        { id: "F1", section: "frozen", decision: "frozen ok" },
        { id: "F2", section: "frozen", decision: "frozen ok" },
      ],
    };
    const verdicts = new Map([
      [
        1,
        [
          { item: "F1", kind: "frozen", frozenKind: 4, label: "critical", rule: "F-K4", why: "weaker" },
          { item: "F2", kind: "frozen", frozenKind: 3, label: "routine", rule: "F-K3", why: "renamed fake" },
        ] satisfies Verdict[],
      ],
    ]);
    const result = score([frozen], verdicts);
    expect(result.frozen).toEqual({
      total: 2,
      rows: [
        { frozenKind: 3, routine: 1, critical: 0 },
        { frozenKind: 4, routine: 0, critical: 1 },
      ],
      unlabelled: 0,
    });
    expect(result.pass).toBe(true);
  });
});

describe("score: the rules behind the Deviation labels (#587)", () => {
  it("counts accepted and overridden Deviations per rule and label, the most used rule first", () => {
    const prs = [pr(1, [OVERRIDE, ACCEPT, ACCEPT]), pr(2, [ACCEPT, OVERRIDE])];
    const verdicts = new Map([
      [1, [verdict("D1", "critical"), verdict("D2", "critical"), verdict("D3", "routine")]],
      [2, [verdict("D1", "critical"), { ...verdict("D2", "critical"), rule: "G-MISMATCH" }]],
    ]);
    expect(score(prs, verdicts).rules).toEqual([
      { rule: "D-OPEN", label: "critical", accepted: 2, overridden: 1 },
      { rule: "D-REUSE", label: "routine", accepted: 1, overridden: 0 },
      { rule: "G-MISMATCH", label: "critical", accepted: 0, overridden: 1 },
    ]);
  });
});

describe("score: edges of the counts (#587)", () => {
  it("counts a Deviation with no decision as an unreadable override", () => {
    const undecided: PrRecord = { number: 1, triggers: [], ticket: "afk", items: [{ id: "D1", section: "deviation" }] };
    const result = score([undecided], labels([1, ["critical"]]));
    expect(result.overridden).toEqual({ critical: 1, total: 1 });
    expect(result.unreadable).toEqual([
      { pr: 1, item: "D1", decision: "", label: "critical", rule: "D-OPEN", why: "the cap" },
    ]);
  });

  it("lists no unreadable decision when every decision reads, and counts critical overrides beside a missed one", () => {
    const result = score([pr(1, [OVERRIDE, OVERRIDE, ACCEPT])], labels([1, ["critical", "routine", "routine"]]));
    expect(result.unreadable).toEqual([]);
    expect(result.overridden).toEqual({ critical: 1, total: 2 });
  });

  it("sorts rules by use, then by name, whatever order they came in", () => {
    const prs = [pr(1, [ACCEPT, OVERRIDE, OVERRIDE, OVERRIDE, OVERRIDE])];
    const rules = ["B-ONE", "A-ONE", "Z-MANY", "Z-MANY", "Z-MANY"];
    const verdicts = new Map([[1, rules.map((rule, i) => ({ ...verdict(`D${i + 1}`, "critical"), rule }))]]);
    expect(score(prs, verdicts).rules.map(({ rule }) => rule)).toEqual(["Z-MANY", "A-ONE", "B-ONE"]);
  });

  it("keeps Frozen-test items out of the overrides and Deviations out of the Frozen-test rows", () => {
    const both: PrRecord = {
      number: 1,
      triggers: ["Frozen-test exception"],
      ticket: "afk",
      items: [
        { id: "D1", section: "deviation", decision: ACCEPT },
        { id: "F1", section: "frozen", decision: "frozen ok" },
        { id: "F2", section: "frozen", decision: "frozen ok" },
      ],
    };
    const verdicts = new Map([
      [
        1,
        [
          verdict("D1", "routine"),
          { item: "F1", kind: "frozen", frozenKind: 2, label: "routine", rule: "F-K2", why: "typo" } satisfies Verdict,
        ],
      ],
    ]);
    const result = score([both], verdicts);
    expect(result.overridesByTicket.afk).toEqual({ prs: 0, overrides: 0 });
    expect(result.frozen).toEqual({ total: 2, rows: [{ frozenKind: 2, routine: 1, critical: 0 }], unlabelled: 1 });
  });
});

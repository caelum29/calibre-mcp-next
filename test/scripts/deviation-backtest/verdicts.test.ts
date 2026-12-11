// The Deviation backtest's verdict reader (#587): the classifier's answer is untrusted text, so it counts
// only when it is a JSON array with one well-formed verdict per item; anything else is a problem to retry.
import { describe, expect, it } from "vitest";
import { parseVerdicts } from "../../../scripts/lib/deviation-backtest/verdicts.mjs";

const ITEMS = [
  { id: "D1", section: "deviation" as const },
  { id: "F1", section: "frozen" as const },
];
const D1 = {
  item: "D1",
  kind: "deviation",
  label: "critical",
  rule: "D-OPEN",
  why: "a 10-second timeout with no source",
};
const F1 = { item: "F1", kind: "frozen", frozenKind: 3, label: "routine", rule: "F-K3", why: "renamed fake" };

describe("parseVerdicts (#587)", () => {
  it("reads a JSON array with one verdict per item", () => {
    expect(parseVerdicts(JSON.stringify([D1, F1]), ITEMS)).toEqual({ verdicts: [D1, F1] });
  });

  it("reads an array inside a json code fence", () => {
    expect(parseVerdicts(`\`\`\`json\n${JSON.stringify([D1, F1])}\n\`\`\``, ITEMS)).toEqual({ verdicts: [D1, F1] });
  });

  it("reads an empty array for a PR with no item", () => {
    expect(parseVerdicts("[]", [])).toEqual({ verdicts: [] });
  });

  it.each([
    ["prose", "D1 is critical.", "the answer is not JSON"],
    ["an object", JSON.stringify({ verdicts: [D1, F1] }), "the answer is not a JSON array"],
    ["a missing item", JSON.stringify([D1]), "no verdict for F1"],
    ["an item twice", JSON.stringify([D1, D1, F1]), "more than one verdict for D1"],
    [
      "an unknown item",
      JSON.stringify([D1, F1, { ...D1, item: "D2" }]),
      "a verdict for D2, which the input does not hold",
    ],
    ["a wrong kind", JSON.stringify([{ ...D1, kind: "frozen", frozenKind: 1 }, F1]), "D1 is a deviation item"],
    ["a label outside the two", JSON.stringify([{ ...D1, label: "minor" }, F1]), "verdict 1 is malformed"],
    [
      "a Frozen-test item without its kind",
      JSON.stringify([D1, { ...F1, frozenKind: undefined }]),
      "F1 has no frozenKind",
    ],
    ["a frozenKind out of range", JSON.stringify([D1, { ...F1, frozenKind: 5 }]), "verdict 2 is malformed"],
  ])("names the problem with %s", (_label, output, problem) => {
    expect(parseVerdicts(output, ITEMS)).toEqual({ problem });
  });
});

describe("parseVerdicts: a fence with a newline after it (#587)", () => {
  it("reads the array", () => {
    expect(parseVerdicts(`\`\`\`json\n${JSON.stringify([D1, F1])}\n\`\`\`\n`, ITEMS)).toEqual({ verdicts: [D1, F1] });
  });
});

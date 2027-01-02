// The list diff: any change to a Baseline list fails, also a rank 2 to 3 shift that no metric average
// would notice.

import { describe, expect, it } from "vitest";

import { evaluateListDiff, type RankedList } from "./list-diff.js";
import { ndcgAtK } from "./metrics.js";
import type { Mode } from "./ranking.js";

const row = (id: string, mode: Mode, retrieved: string[]): RankedList => ({
  id,
  kind: "semantic-paraphrase",
  mode,
  retrieved,
});

const TOP = ["105", "101", "102", "103", "104", "106", "107", "108", "109", "110"];
// relevant 101 moves from rank 2 to rank 3; Hit@1 is unchanged (0 → 0)
const SHIFTED = ["105", "102", "101", "103", "104", "106", "107", "108", "109", "110"];
const baseline = [row("sp-01", "hybrid", TOP), row("sp-02", "hybrid", ["101", "102"]), row("sp-01", "vector", TOP)];
const second = row("sp-02", "hybrid", ["101", "102"]);
const vector = row("sp-01", "vector", TOP);

const at = (rank: number) =>
  ndcgAtK({ matches: Array.from({ length: 10 }, (_, i) => (i === rank - 1 ? ["r"] : [])), relevantCount: 1 }, 10);

describe("evaluateListDiff", () => {
  it("passes when every baseline row reproduces its top-10 list", () => {
    const res = evaluateListDiff(baseline, baseline, 10);
    expect(res.pass).toBe(true);
    expect(res.drops).toEqual([]);
  });

  it("fails on a shift from rank 2 to rank 3", () => {
    // The shift moves nDCG@10, averaged over the 59 positives of the Old server's corpus, by less than the 0.005 it
    // tolerated on an average metric: only the list diff sees it.
    expect((at(2) - at(3)) / 59).toBeLessThan(0.005);

    const res = evaluateListDiff([row("sp-01", "hybrid", SHIFTED), second, vector], baseline, 10);
    expect(res.pass).toBe(false);
    expect(res.drops).toEqual(["hybrid/sp-01 (semantic-paraphrase): top-10 changed at rank 2: 101 → 102"]);
  });

  it("a gain also changes the list, so improvements ratchet", () => {
    const gained = row("sp-01", "hybrid", ["101", ...TOP.filter((k) => k !== "101")]);
    expect(evaluateListDiff([gained, second, vector], baseline, 10).pass).toBe(false);
  });

  it("a length change counts (a result dropped off the list)", () => {
    const current = [row("sp-01", "hybrid", TOP), row("sp-02", "hybrid", ["101"]), vector];
    const res = evaluateListDiff(current, baseline, 10);
    expect(res.drops).toEqual(["hybrid/sp-02 (semantic-paraphrase): top-10 changed at rank 2: 102 → (end)"]);
  });

  it("a row missing from the current run counts as changed", () => {
    const res = evaluateListDiff([row("sp-01", "hybrid", TOP), vector], baseline, 10);
    expect(res.pass).toBe(false);
    expect(res.drops).toEqual(["hybrid/sp-02 (semantic-paraphrase): MISSING"]);
  });

  it("only the top-k prefix is compared", () => {
    const current = [row("sp-01", "hybrid", [...TOP, "999"]), second, vector];
    const longBase = [row("sp-01", "hybrid", [...TOP, "111"]), second, vector];
    expect(evaluateListDiff(current, longBase, 10).pass).toBe(true);
  });
});

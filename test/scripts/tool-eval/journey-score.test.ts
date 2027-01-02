// The scorer of the journey cases (#975): a `figure` case passes when a calibre_get_figures result of
// the run holds the named Figure or page; facts in the answer do not count. Going over the budget is
// reported and does not fail a run, and a case's runs give passes and medians.
import { describe, expect, it } from "vitest";
import type { ExpectedFigure, JourneyCase } from "../../../scripts/lib/tool-eval/journey-case.mjs";
import { scoreJourney, summarizeRuns, type JourneyResult } from "../../../scripts/lib/tool-eval/journey-score.mjs";
import type { JsonObject } from "../../../scripts/lib/tool-eval/case.mjs";
import type { RecordedCall } from "../../../scripts/lib/tool-eval/score.mjs";

const TAGS = { intent: "figure", difficulty: "easy", language: "en", source: "synthetic" } as const;

function aCase(over: Partial<ExpectedFigure> = {}, budget = 1): JourneyCase {
  return {
    id: "en-figure",
    request: "Show me Figure 2.5 from book 13",
    tags: TAGS,
    expect: { kind: "figure", book: 13, labels: ["2.5"], pages: [39], budget, ...over },
    file: "eval/tool-selection/query-accuracy/journeys.json",
  };
}

const GET: RecordedCall = { tool: "calibre_get_figures", arguments: { book_id: 13 } };
const LIST: RecordedCall = { tool: "calibre_list_figures", arguments: { book_id: 13 } };

const figure = (label: string | null, page: number, bookId = 13): JsonObject => ({ book_id: bookId, label, page });
const shown = (...figures: JsonObject[]): JourneyResult => ({
  tool: "calibre_get_figures",
  text: "images",
  isError: false,
  structured: { figures },
});

const score = (evalCase: JourneyCase, ...results: JourneyResult[]) => scoreJourney(evalCase, { calls: [GET], results });

describe("scoreJourney: a figure case", () => {
  it.each([
    ["the named Figure", figure("2.5", 39)],
    ["the named Figure written with a hyphen", figure("2-5", 39)],
    ["the whole named page", figure(null, 39)],
  ])("passes a result holding %s", (_, returned) => {
    expect(score(aCase(), shown(returned)).success).toBe(true);
  });

  it("passes when a later result holds it", () => {
    expect(score(aCase(), shown(figure("2.2", 36)), shown(figure("2.5", 39))).success).toBe(true);
  });

  it.each([
    ["another Figure", figure("2.2", 36), "calibre_get_figures returned Book 13 Figure 2.2"],
    ["the same number in another Book", figure("2.5", 39, 14), "calibre_get_figures returned Book 14 Figure 2.5"],
    ["another page", figure(null, 40), "calibre_get_figures returned Book 13 page 40"],
    [
      "another Figure that stands on the named page",
      figure("2.4", 39),
      "calibre_get_figures returned Book 13 Figure 2.4",
    ],
  ])("fails %s, naming it", (_, returned, failure) => {
    const scored = score(aCase(), shown(returned));

    expect([scored.success, scored.failure]).toEqual([false, `${failure} (calls: calibre_get_figures)`]);
  });

  it("fails a run that asked and was returned nothing", () => {
    const refused: JourneyResult = { tool: "calibre_get_figures", text: "no such figure", isError: true };

    expect(score(aCase(), refused).failure).toBe("calibre_get_figures returned nothing (calls: calibre_get_figures)");
  });

  it("fails a run that never asked, whatever its other results hold", () => {
    const listed: JourneyResult = {
      tool: "calibre_list_figures",
      text: "Figure 2.5",
      isError: false,
      structured: { figures: [figure("2.5", 39)] },
    };
    const scored = scoreJourney(aCase(), { calls: [LIST], results: [listed] });

    expect(scored.failure).toBe("no calibre_get_figures call (calls: calibre_list_figures)");
  });

  it("passes a run over budget, counting its calls and characters", () => {
    const scored = scoreJourney(aCase(), { calls: [LIST, GET], results: [shown(figure("2.5", 39))] });

    expect([scored.success, scored.calls, scored.characters]).toEqual([true, 2, 6]);
  });
});

const run = (success: boolean, calls: number, characters: number) => ({
  caseId: "en-figure",
  tags: TAGS,
  success,
  calls,
  characters,
  ...(!success && { failure: "wrong" }),
});

describe("summarizeRuns", () => {
  it("passes a case most of whose runs pass, with median calls and characters", () => {
    const summary = summarizeRuns(aCase({}, 2), [run(true, 1, 900), run(false, 4, 100), run(true, 2, 500)]);

    expect(summary).toEqual({
      caseId: "en-figure",
      tags: TAGS,
      budget: 2,
      passes: 2,
      runs: 3,
      success: true,
      calls: 2,
      characters: 500,
      overBudget: false,
      failures: ["run 2: wrong"],
    });
  });

  it("marks a case over budget by its median calls", () => {
    const summary = summarizeRuns(aCase(), [run(false, 2, 1), run(false, 2, 1), run(true, 1, 1)]);

    expect([summary.success, summary.overBudget]).toEqual([false, true]);
  });
});

describe("scoreJourney: a call that reached the cap", () => {
  it("says the call was not run, not that it returned nothing", () => {
    expect(score(aCase()).failure).toBe("calibre_get_figures was not run (calls: calibre_get_figures)");
  });
});

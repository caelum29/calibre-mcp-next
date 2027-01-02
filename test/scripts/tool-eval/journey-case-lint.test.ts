// The case shape check accepts the kind `figure` of the journey cases (#975): a Book and the Figure
// labels or PDF pages that answer, in journeys.json with a budget; cases 25 to 30 of #855 are committed.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { lintAccuracyCases, parseJourneyCases } from "../../../scripts/lib/tool-eval/accuracy-case.mjs";
import type { CaseFile, JsonObject } from "../../../scripts/lib/tool-eval/case.mjs";

const FILE = "eval/tool-selection/query-accuracy/journeys.json";

const aCase = (expect: JsonObject) => ({
  id: "en-figure",
  request: "Show me Figure 2.2 from book 13.",
  tags: { intent: "figure", difficulty: "easy", language: "en", source: "synthetic" },
  expect,
});
const file = (expect: JsonObject, path = FILE): CaseFile => ({ path, text: JSON.stringify([aCase(expect)]) });
const messages = (files: CaseFile) => lintAccuracyCases([files]).map((f) => f.message);
const FIGURE = { figure: { book: 13, labels: ["2.2"] }, budget: 1 };

describe("lintAccuracyCases: a figure case", () => {
  it("passes labels, pages or both", () => {
    const shapes = [
      FIGURE,
      { figure: { book: 13, pages: [44] }, budget: 1 },
      { figure: { book: 13, labels: ["2.5"], pages: [39] }, budget: 1 },
    ];

    expect(shapes.map((shape) => messages(file(shape)))).toEqual([[], [], []]);
  });

  it.each([
    ["no Book", { figure: { labels: ["2.2"] }, budget: 1 }, "expect.figure.book is not a Book id"],
    ["neither labels nor pages", { figure: { book: 13 }, budget: 1 }, "expect.figure needs labels or pages"],
    [
      "a label that is not text",
      { figure: { book: 13, labels: [2.2] }, budget: 1 },
      "expect.figure.labels is not a list of figure numbers",
    ],
    [
      "a page below 1",
      { figure: { book: 13, pages: [0] }, budget: 1 },
      "expect.figure.pages is not a list of page numbers",
    ],
    ["no budget", { figure: { book: 13, pages: [1] } }, "expect.budget is missing"],
    ["a second expected set", { ...FIGURE, books: [13] }, "expect.figure stands alone"],
  ])("fails %s", (_, shape, message) => {
    expect(messages(file(shape))).toEqual([message]);
  });

  it("keeps figure cases in journeys.json, and journeys.json to them", () => {
    const elsewhere = file(FIGURE, "eval/tool-selection/query-accuracy/find.json");
    const stranger = file({ books: [13], budget: 1 });

    expect([messages(elsewhere), messages(stranger)]).toEqual([
      ["a case with expect.figure lives in journeys.json"],
      ["journeys.json holds cases with expect.figure only"],
    ]);
  });
});

const committed = () => readFileSync(join(import.meta.dirname, "../../..", FILE), "utf8");

describe("the committed journey cases", () => {
  it("are cases 25 to 30 with their Figures, pages and budgets", () => {
    const cases = parseJourneyCases([{ path: FILE, text: committed() }]);

    expect(cases.map(({ expect: e }) => [e.book, e.labels, e.pages, e.budget])).toEqual([
      [13, ["2.2"], [], 1],
      [14, ["1.3"], [], 2],
      [13, ["2.5"], [39], 1],
      [14, ["2.4"], [163], 1],
      [13, [], [44], 1],
      [12, [], [250], 1],
    ]);
  });
});

// The detail case lint (#660): a Field-question case needs a non-empty list of expected facts
// (`expect.facts`, strings) and a call budget, lives in `detail.json` with no other case, and holds
// no second expected set. Its id may not repeat one of the Book-set files. The committed detail cases
// pass it in `pnpm check`.
import { describe, expect, it } from "vitest";
import {
  lintAccuracyCases,
  parseAccuracyCases,
  parseDetailCases,
} from "../../../scripts/lib/tool-eval/accuracy-case.mjs";
import type { CaseFile, JsonObject, JsonValue } from "../../../scripts/lib/tool-eval/case.mjs";

const FIND = "eval/tool-selection/query-accuracy/find.json";
const DETAIL = "eval/tool-selection/query-accuracy/detail.json";

/** A valid detail case; each test breaks one thing. */
function aCase(expect: JsonObject = { facts: ["OpenIntro", "MIT Press"], budget: 4 }, over: JsonObject = {}) {
  return {
    id: "en-detail-publishers",
    request: "Who publishes The Memoirs of Sherlock Holmes and SICP, 2nd Edition?",
    tags: { intent: "publisher", difficulty: "medium", language: "en", source: "synthetic" },
    expect,
    ...over,
  };
}

const bookSetCase = (id = "en-qa-series") => ({
  id,
  request: "Every Sherlock Holmes book I have",
  tags: { intent: "series", difficulty: "easy", language: "en", source: "synthetic" },
  expect: { reference: 'series:"=Sherlock Holmes"', budget: 3 },
});

const file = (cases: JsonValue[], path = DETAIL): CaseFile => ({ path, text: JSON.stringify(cases) });
const lines = (files: CaseFile[]) =>
  lintAccuracyCases(files).map((f) => `${f.file}${f.caseId ? ` ${f.caseId}` : ""}: ${f.message}`);

describe("lintAccuracyCases: detail cases", () => {
  it("passes a detail case in detail.json beside Book-set cases in another file", () => {
    expect(lines([file([bookSetCase()], FIND), file([aCase()])])).toEqual([]);
  });

  it.each([
    ["an empty list", { facts: [], budget: 4 }],
    ["a fact that is not a string", { facts: ["OpenIntro", 5], budget: 4 }],
    ["a blank fact", { facts: ["OpenIntro", "  "], budget: 4 }],
    ["facts that are not a list", { facts: "OpenIntro", budget: 4 }],
  ])("fails %s", (_, expect_) => {
    expect(lines([file([aCase(expect_)])])).toEqual([
      `${DETAIL} en-detail-publishers: expect.facts is not a non-empty list of strings`,
    ]);
  });

  it("fails a missing budget", () => {
    expect(lines([file([aCase({ facts: ["OpenIntro"] })])])).toEqual([
      `${DETAIL} en-detail-publishers: expect.budget is missing`,
    ]);
  });

  it("fails a budget of 0", () => {
    expect(lines([file([aCase({ facts: ["OpenIntro"], budget: 0 })])])).toEqual([
      `${DETAIL} en-detail-publishers: expect.budget is not a whole number above 0`,
    ]);
  });

  it.each([
    ["a reference", { facts: ["OpenIntro"], reference: "publisher:=OpenIntro", budget: 4 }],
    ["Book ids", { facts: ["OpenIntro"], books: [10], budget: 4 }],
    ["passages", { facts: ["OpenIntro"], passages: [10], budget: 4 }],
  ])("fails two expected sets: facts and %s", (_, expect_) => {
    expect(lines([file([aCase(expect_)])])).toEqual([
      `${DETAIL} en-detail-publishers: expect needs only one of reference, books, passages, facts`,
    ]);
  });

  it("fails an id that a Book-set file uses, naming that file", () => {
    expect(lines([file([bookSetCase("en-detail-publishers")], FIND), file([aCase()])])).toEqual([
      `${DETAIL} en-detail-publishers: id also used in ${FIND}`,
    ]);
  });

  it("fails an id used twice in the detail file", () => {
    expect(lines([file([aCase(), aCase()])])).toEqual([`${DETAIL} en-detail-publishers: id also used in ${DETAIL}`]);
  });

  it("fails a detail case outside detail.json", () => {
    expect(lines([file([aCase()], FIND)])).toEqual([
      `${FIND} en-detail-publishers: a case with expect.facts lives in detail.json`,
    ]);
  });

  it("fails a Book-set case in detail.json", () => {
    expect(lines([file([bookSetCase()])])).toEqual([
      `${DETAIL} en-qa-series: detail.json holds cases with expect.facts only`,
    ]);
  });
});

describe("parseDetailCases", () => {
  it("reads the facts and budget of each detail case with its file", () => {
    const cases = parseDetailCases([file([aCase(), aCase({ facts: ["1892"], budget: 3 }, { id: "second" })])]);

    expect(cases.map((c) => [c.id, c.expect, c.file])).toEqual([
      ["en-detail-publishers", { facts: ["OpenIntro", "MIT Press"], budget: 4 }, DETAIL],
      ["second", { facts: ["1892"], budget: 3 }, DETAIL],
    ]);
  });

  it("reads no Book-set case", () => {
    expect(parseDetailCases([file([bookSetCase()], FIND), file([aCase()])]).map((c) => c.id)).toEqual([
      "en-detail-publishers",
    ]);
  });

  it("throws on a file the lint fails, naming it", () => {
    expect(() => parseDetailCases([file([aCase({ facts: [], budget: 4 })])])).toThrow(DETAIL);
  });
});

describe("parseAccuracyCases beside detail cases", () => {
  it("reads the Book-set cases only, so their dataset and totals stay as they were", () => {
    expect(parseAccuracyCases([file([bookSetCase()], FIND), file([aCase()])]).map((c) => c.id)).toEqual([
      "en-qa-series",
    ]);
  });
});

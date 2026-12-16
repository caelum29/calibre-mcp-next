// The detail scorer of the query-accuracy eval (#660): a Field question over several Books succeeds
// when the model's final answer text holds every expected fact (any case, extra text allowed); tool
// calls and characters count as for the Book-set cases, and the characters are also split per tool name.
import { describe, expect, it } from "vitest";
import type { DetailCase } from "../../../scripts/lib/tool-eval/accuracy-case.mjs";
import { accuracyTotals } from "../../../scripts/lib/tool-eval/accuracy-score.mjs";
import { scoreDetail, type PlayedDetail } from "../../../scripts/lib/tool-eval/detail-score.mjs";

const TAGS = { intent: "tags", difficulty: "easy", language: "en", source: "synthetic" } as const;

function aCase(facts: string[], id = "en-detail-openintro-tags"): DetailCase {
  return {
    id,
    request: "Which tags do the OpenIntro books have?",
    tags: TAGS,
    expect: { facts, budget: 4 },
    file: "eval/tool-selection/query-accuracy/detail.json",
  };
}

const CASE = aCase(["Detective", "Statistics"]);

const call = (tool: string) => ({ tool, arguments: {} });
const result = (tool: string, text: string) => ({ tool, text });

function played(over: Partial<PlayedDetail> = {}): PlayedDetail {
  return {
    calls: [call("calibre_find_books")],
    results: [result("calibre_find_books", "2 Books")],
    answer: "Memoirs: Detective. Modern Statistics: Statistics.",
    ...over,
  };
}

describe("scoreDetail: success", () => {
  it("succeeds when the answer text holds every fact, with extra text around them", () => {
    expect(scoreDetail(CASE, played()).success).toBe(true);
  });

  it("compares in any case", () => {
    expect(scoreDetail(aCase(["OpenIntro"]), played({ answer: "the publisher is openintro" })).success).toBe(true);
  });

  it("compares on the trimmed fact", () => {
    expect(scoreDetail(aCase([" Textbook "]), played({ answer: "Tags: Textbook" })).success).toBe(true);
  });

  it("fails an answer missing facts, naming each of them", () => {
    const score = scoreDetail(
      aCase(["Detective", "Statistics", "Textbook"]),
      played({ answer: "Only Detective is a tag." }),
    );

    expect([score.success, score.failure]).toEqual([false, 'missing "Statistics", "Textbook"']);
  });

  it("fails a case whose final answer text is empty", () => {
    const score = scoreDetail(CASE, played({ answer: "" }));

    expect([score.success, score.failure]).toEqual([false, "no final answer text"]);
  });

  it("fails a case whose final answer text is only white space", () => {
    expect(scoreDetail(CASE, played({ answer: " \n\t" })).failure).toBe("no final answer text");
  });

  it("does not read the tool results as the answer", () => {
    const score = scoreDetail(
      CASE,
      played({ answer: "", results: [result("calibre_get_book", "Tags: Detective, Statistics")] }),
    );

    expect(score.success).toBe(false);
  });

  it("keeps the case id and tags", () => {
    const score = scoreDetail(CASE, played());

    expect([score.caseId, score.tags]).toEqual(["en-detail-openintro-tags", TAGS]);
  });
});

describe("scoreDetail: tool calls and characters", () => {
  it("counts every call of the run", () => {
    const calls = [call("calibre_find_books"), call("calibre_get_book"), call("calibre_get_book")];

    expect(scoreDetail(CASE, played({ calls })).calls).toBe(3);
  });

  it("counts the characters of every result's text, Cyrillic letters and a character outside the BMP as one each", () => {
    const results = [result("calibre_get_book", "Пушкін"), result("calibre_get_book", "📚")];

    expect(scoreDetail(CASE, played({ results })).characters).toBe(7);
  });

  it("splits the characters per tool name, the tool with most characters first", () => {
    const results = [
      result("calibre_find_books", "x".repeat(310)),
      result("calibre_get_book", "y".repeat(2500)),
      result("calibre_get_book", "y".repeat(2620)),
    ];

    expect(scoreDetail(CASE, played({ results })).byTool).toEqual([
      { tool: "calibre_get_book", characters: 5120 },
      { tool: "calibre_find_books", characters: 310 },
    ]);
  });

  it("orders tools with equal characters by name", () => {
    const results = [result("calibre_get_book", "abc"), result("calibre_find_books", "abc")];

    expect(scoreDetail(CASE, played({ results })).byTool.map((t) => t.tool)).toEqual([
      "calibre_find_books",
      "calibre_get_book",
    ]);
  });

  it("has no tool to split a run without results", () => {
    const score = scoreDetail(CASE, played({ calls: [], results: [] }));

    expect([score.calls, score.characters, score.byTool]).toEqual([0, 0, []]);
  });

  it("sums per run with the Book-set totals' rule", () => {
    const scores = [
      scoreDetail(CASE, played({ calls: [call("a"), call("b")], results: [result("a", "12345"), result("b", "123")] })),
      scoreDetail(CASE, played({ answer: "", calls: [call("a")], results: [result("a", "1234567")] })),
    ];

    expect(accuracyTotals(scores)).toEqual({ succeeded: 1, total: 2, calls: 3, characters: 15 });
  });
});

describe("scoreDetail: the failure line", () => {
  it("names a missing fact without the white space around it", () => {
    expect(scoreDetail(aCase([" Textbook "]), played({ answer: "Tags: Fiction" })).failure).toBe('missing "Textbook"');
  });
});

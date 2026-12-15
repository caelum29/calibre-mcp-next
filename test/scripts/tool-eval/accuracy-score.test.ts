// The query-accuracy scorer (#469): success is the agent's answer holding exactly the expected Book
// set (every expected Book among the hits, for a passage task), tool calls count every call, result
// size counts the characters of every tool result's text, and two runs compare lexicographically.
import { describe, expect, it } from "vitest";
import type { AccuracyCase, ExpectedSet } from "../../../scripts/lib/tool-eval/accuracy-case.mjs";
import {
  accuracyTotals,
  answerCall,
  compareAccuracy,
  scoreAccuracy,
  type BookSet,
  type PlayedSearch,
} from "../../../scripts/lib/tool-eval/accuracy-score.mjs";
import type { RecordedCall } from "../../../scripts/lib/tool-eval/score.mjs";

const TAGS = { intent: "find", difficulty: "easy", language: "en", source: "synthetic" } as const;

function aCase(expected: ExpectedSet, id = "en-qa-series"): AccuracyCase {
  return {
    id,
    request: "Every Sherlock Holmes book",
    tags: TAGS,
    expect: { ...expected, budget: 3 },
    file: "eval/tool-selection/query-accuracy/x.json",
  };
}

const REFERENCE = aCase({ kind: "reference", reference: 'series:"=Sherlock Holmes"' });
const FIXED = aCase({ kind: "books", books: [13] });
const PASSAGE = aCase({ kind: "passages", books: [9] });

const found = (...books: number[]): BookSet => ({ ok: true, books });
const find = (query: string): RecordedCall => ({ tool: "calibre_find_books", arguments: { query } });
const fullText = (query: string): RecordedCall => ({ tool: "calibre_search_full_text", arguments: { query } });

function played(over: Partial<PlayedSearch> = {}): PlayedSearch {
  return {
    calls: [find("series:Sherlock")],
    results: ["2 Books"],
    expected: found(3, 10),
    answer: found(3, 10),
    ...over,
  };
}

describe("scoreAccuracy: success", () => {
  it("succeeds when the answer holds exactly the reference's Books, in any order", () => {
    expect(scoreAccuracy(REFERENCE, played({ answer: found(10, 3) })).success).toBe(true);
  });

  it("fails an answer missing a Book, naming it", () => {
    const score = scoreAccuracy(REFERENCE, played({ answer: found(3) }));

    expect([score.success, score.failure]).toEqual([false, "answer 3: missing 10"]);
  });

  it("fails an answer with an extra Book, naming it", () => {
    const score = scoreAccuracy(REFERENCE, played({ answer: found(3, 4, 10) }));

    expect([score.success, score.failure]).toEqual([false, "answer 3, 4, 10: extra 4"]);
  });

  it("names both the missing and the extra Books", () => {
    expect(scoreAccuracy(REFERENCE, played({ answer: found(4, 3) })).failure).toBe("answer 3, 4: missing 10, extra 4");
  });

  it("checks fixed Book ids the same way", () => {
    const right = scoreAccuracy(FIXED, played({ expected: found(13), answer: found(13) }));
    const wrong = scoreAccuracy(FIXED, played({ expected: found(13), answer: found(12, 13) }));

    expect([right.success, wrong.failure]).toEqual([true, "answer 12, 13: extra 12"]);
  });

  it("succeeds a passage task when every expected Book is among the hits, others allowed", () => {
    const score = scoreAccuracy(PASSAGE, played({ expected: found(9), answer: found(7, 9) }));

    expect(score.success).toBe(true);
  });

  it("fails a passage task whose hits miss an expected Book", () => {
    const score = scoreAccuracy(PASSAGE, played({ expected: found(9, 11), answer: found(9, 14) }));

    expect([score.success, score.failure]).toEqual([false, "hits 9, 14: missing 11"]);
  });

  it("fails a case whose model made no answer call", () => {
    const score = scoreAccuracy(REFERENCE, played({ calls: [], results: [], answer: undefined }));

    expect([score.success, score.failure]).toEqual([false, "no calibre_find_books call"]);
  });

  it("fails a passage case whose model made no full-text search", () => {
    expect(scoreAccuracy(PASSAGE, played({ expected: found(9), answer: undefined })).failure).toBe(
      "no calibre_search_full_text call",
    );
  });

  it("fails a case whose answer cannot be read again", () => {
    const score = scoreAccuracy(REFERENCE, played({ answer: { ok: false, error: "invalid_query" } }));

    expect([score.success, score.failure]).toEqual([false, "the last calibre_find_books call failed: invalid_query"]);
  });

  it("fails a case whose reference cannot be read, naming the expression", () => {
    const score = scoreAccuracy(REFERENCE, played({ expected: { ok: false, error: "Calibre answered 500" } }));

    expect([score.success, score.failure]).toEqual([
      false,
      'reference series:"=Sherlock Holmes" failed: Calibre answered 500',
    ]);
  });

  it("names an empty answer as none", () => {
    expect(scoreAccuracy(FIXED, played({ expected: found(13), answer: found() })).failure).toBe(
      "answer none: missing 13",
    );
  });

  it("matches an empty expected set with an empty answer", () => {
    expect(scoreAccuracy(REFERENCE, played({ expected: found(), answer: found() })).success).toBe(true);
  });
});

describe("scoreAccuracy: tool calls and characters", () => {
  it("counts every call of the run, the answer call included", () => {
    const calls = [fullText("Holmes"), find("Holmes"), find("series:Sherlock")];

    expect(scoreAccuracy(REFERENCE, played({ calls })).calls).toBe(3);
  });

  it("counts the characters of every result's text, Cyrillic letters as one each", () => {
    const score = scoreAccuracy(REFERENCE, played({ results: ["abc", "Пушкін", ""] }));

    expect(score.characters).toBe(9);
  });

  it("counts a character outside the Basic Multilingual Plane as one", () => {
    expect(scoreAccuracy(REFERENCE, played({ results: ["📚"] })).characters).toBe(1);
  });
});

describe("answerCall", () => {
  it("is the last calibre_find_books call for a Book-set task", () => {
    const calls = [find("Holmes"), fullText("Holmes"), find("series:Sherlock"), fullText("Watson")];

    expect(answerCall(REFERENCE, calls)).toEqual(find("series:Sherlock"));
  });

  it("is the last calibre_search_full_text call for a passage task", () => {
    const calls = [fullText("Morlock"), fullText("Morlocks"), find("Wells")];

    expect(answerCall(PASSAGE, calls)).toEqual(fullText("Morlocks"));
  });

  it("is undefined when the model never called the answer tool", () => {
    expect(answerCall(FIXED, [fullText("statistics")])).toBeUndefined();
  });
});

describe("accuracyTotals", () => {
  it("sums successes, calls and characters over the cases", () => {
    const scores = [
      scoreAccuracy(REFERENCE, played({ calls: [find("a"), find("b")], results: ["12345", "123"] })),
      scoreAccuracy(FIXED, played({ expected: found(13), answer: found(12), results: ["1234567"] })),
    ];

    expect(accuracyTotals(scores)).toEqual({ succeeded: 1, total: 2, calls: 3, characters: 15 });
  });

  it("is all zeros for no cases", () => {
    expect(accuracyTotals([])).toEqual({ succeeded: 0, total: 0, calls: 0, characters: 0 });
  });
});

const run = (succeeded: number, calls: number, characters: number) => ({ succeeded, calls, characters });

describe("compareAccuracy", () => {
  it("ranks more successes first, whatever the calls and characters", () => {
    expect(Math.sign(compareAccuracy(run(10, 40, 90_000), run(9, 12, 1000)))).toBe(-1);
  });

  it("ranks fewer calls first when successes tie, whatever the characters", () => {
    expect(Math.sign(compareAccuracy(run(9, 13, 100), run(9, 12, 90_000)))).toBe(1);
  });

  it("ranks fewer characters first when successes and calls tie", () => {
    expect(Math.sign(compareAccuracy(run(9, 12, 999), run(9, 12, 1000)))).toBe(-1);
  });

  it("is 0 for two equal runs", () => {
    expect(compareAccuracy(run(9, 12, 1000), run(9, 12, 1000))).toBe(0);
  });

  it("sorts runs best first", () => {
    const runs = [run(8, 10, 10), run(9, 12, 1000), run(9, 11, 5000), run(9, 11, 4000)];

    expect([...runs].sort(compareAccuracy)).toEqual([
      run(9, 11, 4000),
      run(9, 11, 5000),
      run(9, 12, 1000),
      run(8, 10, 10),
    ]);
  });
});

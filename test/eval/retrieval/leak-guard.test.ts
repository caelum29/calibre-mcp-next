// A no-overlap-paraphrase query shares no word with its target Book (text, title, authors), so the keyword
// half cannot find the Book and a hit there shows the vectors alone.

import { describe, expect, it } from "vitest";

import { loadCorpus, loadQueries } from "./golden-set.js";
import { ftsOverlap, leakedStems } from "./leak-guard.js";

const books = loadCorpus(import.meta.dirname);
const queries = loadQueries(import.meta.dirname, books);
const bookText = (id: number) => {
  const book = books.find((candidate) => candidate.bookId === id)!;
  return [book.text, book.title, ...book.authors, ...book.figures.map((figure) => figure.caption)].join("\n");
};
const targetOf = (relevant: readonly (number | { bookId: number })[]) => {
  const first = relevant[0]!;
  return typeof first === "number" ? first : first.bookId;
};

const noOverlap = queries.filter((q) => q.kind === "no-overlap-paraphrase");
const cases = noOverlap.map((q) => [q.id, q] as const);

describe("no-overlap-paraphrase lexical-leak guard", () => {
  it("covers all 8 queries, at least 5 on the three new books 122-124", () => {
    expect(noOverlap).toHaveLength(8);
    expect(noOverlap.filter((q) => [122, 123, 124].includes(targetOf(q.relevant))).length).toBeGreaterThanOrEqual(5);
  });

  it.each(cases)("%s shares no content stem with its target book", (_, q) => {
    expect(leakedStems(q.query, bookText(targetOf(q.relevant)))).toEqual([]);
  });

  it("catches a planted counter-example", () => {
    expect(leakedStems("why does memoization speed up a recursive Fibonacci", bookText(122))).toEqual([
      "memoiz",
      "recurs",
      "fibonacci",
    ]);
  });

  it("ignores stop words and stems shorter than 3 characters, in EN and RU", () => {
    expect(leakedStems("what is the cache for", "the cache is for what")).toEqual(["cach"]);
    expect(leakedStems("что такое кэш и где он", "кэш и где он что")).toEqual(["кэш"]);
    expect(leakedStems("an ox at sea", "an ox at sea")).toEqual(["sea"]);
  });
});

describe("no-overlap-paraphrase: no FTS token shared with the target book", () => {
  it.each(cases)("%s matches nothing in its target book", (_, q) => {
    expect(ftsOverlap(q.query, bookText(targetOf(q.relevant)))).toEqual([]);
  });

  it("counts stop words and short stems, which the keyword half matches too", () => {
    expect(ftsOverlap("what is the cache for", "the cache is for what")).toEqual(["what", "is", "the", "cach", "for"]);
    expect(ftsOverlap("кэш в сети", "в кэше")).toEqual(["кэш", "в"]);
    expect(ftsOverlap("unrelated words only", "the cache is for what")).toEqual([]);
  });
});

describe("ftsOverlap and identifier tokens", () => {
  it("flags a hyphenated raw token shared with the text", () => {
    expect(ftsOverlap("three-way", "a three-way partition")).toContain("three-way");
  });

  it("flags a dotted identifier shared with the text, also at a sentence end", () => {
    expect(ftsOverlap("node.js", "We use Node.js.")).toContain("node.js");
  });

  it("does not flag an identifier the text lacks", () => {
    expect(ftsOverlap("c++", "plain words only")).toEqual([]);
  });
});

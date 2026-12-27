// What the mutation run of #458 showed the first tests left open: the words of the plain-Field
// findings, the author sort of untidy and suffixed names, and many duplicated series numbers.
import { describe, expect, it } from "vitest";
import { authorToAuthorSort } from "../../../src/domain/curation/authors.js";
import { runMetadataChecks, type CheckedBook } from "../../../src/domain/curation/metadata-check.js";

const book = (over: Partial<CheckedBook> = {}): CheckedBook => ({
  id: 1,
  title: "Good Title",
  authors: ["Real Author"],
  identifiers: {},
  tags: ["t"],
  publisher: "P",
  published: "2020-01-01",
  ...over,
});

describe("the words of a finding", () => {
  it("says what to do about missing Fields and about a missing volume", () => {
    const books = [
      book({ tags: [], series: { name: "S", index: 1 } }),
      book({ id: 2, title: "795731065", series: { name: "S", index: 3 } }),
    ];
    const checks = ["missing_metadata", "raw_filename_title", "series_gaps"] as const;
    const issues = runMetadataChecks(books, { checks, narrowed: false });
    expect(issues.map((issue) => [issue.check, issue.message, issue.fix.advice])).toEqual([
      ["missing_metadata", "Missing metadata: tags.", "Fill in the missing Fields."],
      [
        "raw_filename_title",
        "Title looks like a raw file name.",
        "Run calibre_lookup_metadata with this book_id: it looks the Book up online and proposes its title.",
      ],
      [
        "series_gaps",
        'Series "S": missing index 2.',
        "Check the series_index of the series' Books, or add the missing volume.",
      ],
    ]);
  });

  it("names the first 20 duplicated numbers and counts the rest", () => {
    const numbers = Array.from({ length: 21 }, (_, i) => i + 1);
    const books = [...numbers, ...numbers].map((index, i) => book({ id: i + 1, series: { name: "S", index } }));
    const [issue] = runMetadataChecks(books, { checks: ["series_gaps"], narrowed: false });
    expect(issue?.message).toBe(`Series "S": duplicate index ${numbers.slice(0, 20).join(", ")} and 1 more.`);
  });
});

describe("authorToAuthorSort on untidy names", () => {
  it.each([
    ["  Paul   Graham ", "Graham, Paul"],
    ["Ralph Johnson Jr.", "Johnson, Ralph Jr."],
    // two words are a given name and a surname, even when the surname reads as a suffix
    ["Smith Jr", "Jr, Smith"],
  ])("sorts %j as %j", (name, sort) => {
    expect(authorToAuthorSort(name)).toBe(sort);
  });
});

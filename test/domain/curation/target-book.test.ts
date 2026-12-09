// The Target Book of a Duplicate group (#490, Spec #483 Q5): which Fields count as filled, and the
// rule that puts the Target Book ahead of the runner-up.
import { describe, expect, it } from "vitest";
import type { BookSummaryRecord, CustomField } from "../../../src/domain/book/book.js";
import { filledFields, targetOf } from "../../../src/domain/curation/target-book.js";

/** A summary with no Field filled but its title. */
const bare = (over: Partial<BookSummaryRecord> = {}): BookSummaryRecord => ({
  id: 1,
  title: "Go",
  authors: [],
  lastModified: "2026-01-01T00:00:00+00:00",
  added: "2026-01-01T00:00:00+00:00",
  tags: [],
  rating: 0,
  languages: [],
  customFields: [],
  identifiers: {},
  formats: [],
  ...over,
});

const column = (datatype: CustomField["datatype"], value: CustomField["value"]): CustomField => ({
  key: "#c",
  name: "C",
  datatype,
  value,
});

describe("filledFields", () => {
  it("counts nothing for a Book with only a title", () => {
    expect(filledFields(bare())).toBe(0);
  });

  it.each<[string, Partial<BookSummaryRecord>]>([
    ["real authors", { authors: ["Jane Austen"] }],
    ["a publisher", { publisher: "Penguin" }],
    ["a publication date", { published: "1998-05-31T21:00:00+00:00" }],
    ["a series", { series: { name: "Classics", index: 1 } }],
    ["a rating", { rating: 1 }],
    ["tags", { tags: ["Fiction"] }],
    ["languages", { languages: ["eng"] }],
    ["an identifier", { identifiers: { gutenberg: "1342" } }],
    ["a custom column with a value", { customFields: [column("text", "x")] }],
    ["a custom number of 0", { customFields: [column("int", 0)] }],
  ])("counts %s as one filled Field", (_what, over) => {
    expect(filledFields(bare(over))).toBe(1);
  });

  it.each<[string, Partial<BookSummaryRecord>]>([
    ["Calibre's Unknown author", { authors: ["Unknown"] }],
    ["an empty publisher", { publisher: "" }],
    ["a custom column with no value", { customFields: [column("text", null)] }],
    ["an empty custom text", { customFields: [column("text", "")] }],
    ["an empty custom list", { customFields: [column("text", [])] }],
    ["a composite column, whose value is computed", { customFields: [column("composite", "Go (reading)")] }],
  ])("does not count %s", (_what, over) => {
    expect(filledFields(bare(over))).toBe(0);
  });
});

describe("targetOf", () => {
  it("names the rule on which the Target Book beats the runner-up, not the last-placed Book", () => {
    const books = [
      bare({ id: 1, formats: ["EPUB"] }),
      bare({ id: 2, formats: ["EPUB"], identifiers: { isbn: "9780132350884" } }),
      bare({ id: 3, formats: [] }),
    ];
    expect(targetOf(books)).toEqual({ targetId: 2, rule: "isbn" });
  });

  it("reads a Book without Formats listed as holding none", () => {
    const { formats: _none, ...unlisted } = bare({ id: 1 });
    expect(targetOf([unlisted, bare({ id: 2, formats: ["PDF"] })])).toEqual({ targetId: 2, rule: "formats" });
  });

  it("names the lowest id as the rule for a lone Book", () => {
    expect(targetOf([bare({ id: 5 })])).toEqual({ targetId: 5, rule: "lowest_id" });
  });
});

// The facts of any chosen Books (#839): the verdict, a line per Book and what they share and where they
// differ, for Books the Duplicate search never put together.
import { describe, expect, it } from "vitest";
import { bookFacts, bookLine, factLines } from "../../../src/domain/curation/book-facts.js";
import { aBook } from "../../fakes/builders.js";

const cleanCode = aBook({ id: 327, title: "Clean Code", authors: ["Robert C. Martin"], formats: ["PDF"] });
const refactoring = aBook({ id: 1429, title: "Refactoring", authors: ["Martin Fowler"], formats: ["PDF"] });

describe("bookFacts", () => {
  it("gives the verdict, the Books by id and their facts for two Books that are not Duplicates", () => {
    const facts = bookFacts([refactoring, cleanCode]);
    expect(facts.verdict).toBe("different");
    expect(facts.books.map(bookLine)).toEqual([
      "- Book 327: Clean Code — Robert C. Martin | Formats PDF | no ISBN | languages eng",
      "- Book 1429: Refactoring — Martin Fowler | Formats PDF | no ISBN | languages eng",
    ]);
    expect(facts.shared).toEqual([]);
    expect(facts.differ).toEqual([
      { fact: "both_have_format", bookIds: [327, 1429], value: "PDF" },
      { fact: "titles_differ", bookIds: [327, 1429], value: null },
    ]);
    expect(factLines(facts)).toEqual([
      "  Shared: nothing",
      "  Differ: both_have_format PDF (Books 327, 1429); titles_differ (Books 327, 1429)",
    ]);
  });

  it("reads editions published years apart as different works", () => {
    const first = aBook({ id: 1, title: "Emma", authors: ["Jane Austen"], published: "1995-06-01T00:00:00+00:00" });
    const later = aBook({ id: 2, title: "Emma", authors: ["Jane Austen"], published: "2015-06-01T00:00:00+00:00" });
    expect(bookFacts([first, later]).verdict).toBe("different");
  });
});

describe("bookLine", () => {
  it("says a Book without Formats has none and counts its Annotations, one or more", () => {
    const { formats: _formats, ...bare } = aBook({ id: 8, title: "Emma", authors: ["Jane Austen"] });
    const [book] = bookFacts([bare]).books;
    if (book === undefined) throw new Error("one Book in, one Book out");
    expect(book.formats).toEqual([]);
    expect(bookLine({ ...book, annotationCount: 1 })).toBe(
      "- Book 8: Emma — Jane Austen | no Formats | no ISBN | languages eng | 1 Annotation",
    );
    expect(bookLine({ ...book, annotationCount: 2 })).toContain("| 2 Annotations");
  });
});

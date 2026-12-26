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
});

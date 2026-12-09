// #550: one "same work?" judgement shared by the Duplicate groups and the merge Preview (#487).
// An unmarked title vs an Nth-edition title (N ≥ 2) is a likely edition pair, not a clean duplicate.
// Ported from calibre-mcp (ADR-0017); its mergeSafety numbers are gone (Spec Q3).
import { describe, expect, it } from "vitest";
import { splitEdition } from "../../../src/domain/book/edition.js";
import type { CandidateBook } from "../../../src/domain/book/normalize.js";
import { duplicateGroups, groupVerdict, pairVerdict } from "../../../src/domain/curation/duplicates.js";

type Book = CandidateBook;

function book(over: Partial<Book> = {}): Book {
  return { id: 1, title: "", authors: [], identifiers: {}, ...over };
}

// The pairs from the issue (Programming Books, 2026-11-11 acceptance pass).
const ansible990 = book({
  id: 990,
  title: "Learn Ansible",
  authors: ["Russ McKendrick"],
  pubdate: "2024-05-08T00:00:00+00:00",
});
const ansible543 = book({
  id: 543,
  title: "Learn Ansible - Second Edition: Automate your cloud infrastructure",
  authors: ["Russ McKendrick"],
  pubdate: "2024-05-30T00:00:00+00:00",
  identifiers: { isbn: "9781835088913" },
});
const matlab1028 = book({
  id: 1028,
  title: "MATLAB for Machine Learning",
  authors: ["Giuseppe Ciaburro"],
});
const matlab394 = book({
  id: 394,
  title: "MATLAB for Machine Learning - Second Edition: Unlock the power of deep learning",
  authors: ["Giuseppe Ciaburro"],
});
const scratchA = book({ id: 1377, title: "zz-v1-check A", authors: ["Test Author"] });
const scratchB = book({ id: 1378, title: "zz-v1-check B", authors: ["Test Author"] });

describe("spelled-out edition ordinals (#550)", () => {
  const words = ["second", "third", "fourth", "fifth", "sixth", "seventh", "eighth", "ninth", "tenth"];
  for (const [i, w] of words.entries()) {
    it(`parses "${w} edition" as edition ${i + 2}`, () => {
      expect(splitEdition(`learn ansible - ${w} edition: automate`).edition).toBe(i + 2);
    });
  }
});

describe("pairVerdict (#550)", () => {
  it("flags an unmarked title vs a Second Edition title as a likely edition pair", () => {
    expect(pairVerdict(ansible990, ansible543)).toBe("edition?");
  });

  it("flags the MATLAB pair as a likely edition pair", () => {
    expect(pairVerdict(matlab1028, matlab394)).toBe("edition?");
  });

  it("is symmetric", () => {
    expect(pairVerdict(ansible543, ansible990)).toBe("edition?");
  });

  it("calls two different titles by one author different works", () => {
    expect(pairVerdict(scratchA, scratchB)).toBe("different");
  });

  it("keeps two copies of one unmarked title the same work", () => {
    expect(pairVerdict(ansible990, { ...ansible990, id: 991 })).toBe("same");
  });

  it("treats an unmarked title as the first edition", () => {
    expect(
      pairVerdict(
        book({ title: "Clean Code", authors: ["Robert Martin"] }),
        book({ title: "Clean Code 1st Edition", authors: ["Robert Martin"] }),
      ),
    ).toBe("same");
  });

  it("matches a spelled-out and a numeric marker of the same edition", () => {
    expect(
      pairVerdict(
        book({ title: "Go - Second Edition", authors: ["A"] }),
        book({ title: "Go 2nd ed.", authors: ["A"] }),
      ),
    ).toBe("same");
  });

  it("calls two different numbered editions different works", () => {
    expect(
      pairVerdict(book({ title: "Go 2nd Edition", authors: ["A"] }), book({ title: "Go 3rd Edition", authors: ["A"] })),
    ).toBe("different");
  });
});

describe("Duplicate groups use the same judgement (#550)", () => {
  it("reads the Ansible edition pair as edition?, not as a clean duplicate", () => {
    const groups = duplicateGroups([ansible990, ansible543]);
    expect(groups.map((g) => [g.books.map((b) => b.id), g.verdict])).toEqual([[[543, 990], "edition?"]]);
  });

  it("reads the MATLAB edition pair as edition?", () => {
    const groups = duplicateGroups([matlab1028, matlab394]);
    expect(groups.map((g) => g.verdict)).toEqual(["edition?"]);
  });

  it("keeps a true duplicate same", () => {
    const groups = duplicateGroups([ansible990, { ...ansible990, id: 991 }]);
    expect(groups.map((g) => g.verdict)).toEqual(["same"]);
  });
});

describe("groupVerdict (#550)", () => {
  it("reads the Ansible pair as edition?", () => {
    expect(groupVerdict([ansible990, ansible543])).toBe("edition?");
  });

  it("reads two different works as different", () => {
    expect(groupVerdict([scratchA, scratchB])).toBe("different");
  });

  it("keeps a true duplicate same", () => {
    expect(groupVerdict([ansible990, { ...ansible990, id: 991 }])).toBe("same");
  });

  it("takes the worst pair of a 3-book set", () => {
    expect(groupVerdict([ansible990, { ...ansible990, id: 991 }, ansible543])).toBe("edition?");
  });

  it("reads a one-book set as same", () => {
    expect(groupVerdict([ansible990])).toBe("same");
  });
});

// #487 (Spec #483, Further Notes): a pair with the same ISBN reads `same` whatever its titles.
describe("pairVerdict on an ISBN pair (#487)", () => {
  it("should_read_an_isbn_10_and_its_isbn_13_as_same_across_titles", () => {
    expect(
      pairVerdict(
        book({ id: 327, title: "Clean Code", authors: ["A"], identifiers: { isbn: "0306406152" } }),
        book({ id: 1429, title: "Clean Code 2nd Edition", authors: ["A"], identifiers: { isbn: "9780306406157" } }),
      ),
    ).toBe("same");
  });

  it("should_read_a_book_without_authors_like_its_titled_copy_as_same", () => {
    expect(pairVerdict(book({ title: "Clean Code", authors: ["A"] }), book({ title: "clean-code" }))).toBe("same");
  });
});

describe("groupVerdict of any pair order (#487)", () => {
  it("should_take_the_worst_pair_when_it_is_not_the_last", () => {
    expect(groupVerdict([ansible543, ansible990, { ...ansible990, id: 991 }])).toBe("edition?");
  });
});

describe("groupVerdict of one Book (#487)", () => {
  it("should_read_one_book_with_a_wordless_title_as_same", () => {
    expect(groupVerdict([book({ title: "???" })])).toBe("same");
  });
});

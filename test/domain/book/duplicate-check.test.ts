// Domain seam (#33): the searches that find a file's candidates, and which candidates it duplicates
// by ISBN (an ISBN-10 and its ISBN-13 are one) or by the same-work matcher (#204, #341, #370).
import { describe, expect, it } from "vitest";
import { candidateOf, duplicateQueries, findDuplicates } from "../../../src/domain/book/duplicate-check.js";
import type { CandidateBook } from "../../../src/domain/book/normalize.js";
import { aBook } from "../../fakes/builders.js";

const candidate = (over: Partial<CandidateBook>): CandidateBook => ({
  id: 1,
  title: "",
  authors: [],
  identifiers: {},
  ...over,
});

describe("duplicateQueries", () => {
  it("should_search_the_isbn_the_title_words_and_the_main_title", () => {
    expect(
      duplicateQueries({ title: "Clean Code: A Handbook", authors: ["Robert C. Martin"], isbn: "9780132350884" }),
    ).toEqual([
      "identifiers:isbn:9780132350884 or identifiers:isbn:0132350882",
      'title:"Clean Code A Handbook"',
      'title:"Clean Code"',
    ]);
  });

  // #232: the Library keeps ISBN-10s written before ADR-0033, so the search names both forms.
  it("should_search_both_forms_of_an_isbn_10_in_one_query", () => {
    expect(duplicateQueries({ title: "—", authors: [], isbn: "0306406152" })).toEqual([
      "identifiers:isbn:9780306406157 or identifiers:isbn:0306406152",
    ]);
  });

  it("should_search_both_forms_of_a_978_isbn_13_in_one_query", () => {
    expect(duplicateQueries({ title: "—", authors: [], isbn: "9780306406157" })).toEqual([
      "identifiers:isbn:9780306406157 or identifiers:isbn:0306406152",
    ]);
  });

  it("should_search_a_979_isbn_13_alone_since_it_has_no_isbn_10", () => {
    expect(duplicateQueries({ title: "—", authors: [], isbn: "9791032305690" })).toEqual([
      "identifiers:isbn:9791032305690",
    ]);
  });

  it("should_search_only_the_title_words_without_an_isbn_or_a_subtitle", () => {
    expect(duplicateQueries({ title: "Café Society", authors: [] })).toEqual(['title:"Cafe Society"']);
  });

  it("should_cap_the_title_words_at_eight_and_escape_a_quoted_main_title", () => {
    expect(duplicateQueries({ title: 'one two three four five six seven eight nine: "x"', authors: [] })).toEqual([
      'title:"one two three four five six seven eight"',
      'title:"one two three four five six seven eight nine"',
    ]);
    expect(duplicateQueries({ title: String.raw`=Say "Hi" \ now (2nd)`, authors: [] })).toEqual([
      'title:"Say Hi now 2nd"',
      String.raw`title:"Say \"Hi\" \\ now"`,
    ]);
  });

  it("should_strip_every_leading_match_kind_sign_from_the_main_title", () => {
    expect(duplicateQueries({ title: "=~ ^Go: Basics", authors: [] })).toEqual(['title:"Go Basics"', 'title:"Go"']);
  });

  it("should_search_nothing_by_title_for_a_title_without_words", () => {
    expect(duplicateQueries({ title: "—", authors: [] })).toEqual([]);
  });

  // #809: the words lose the sign, and `title:"C Primer"` does not find "C++ Primer".
  it("should_also_search_a_title_with_its_symbols", () => {
    expect(duplicateQueries({ title: "C++ Primer", authors: [] })).toEqual(['title:"C Primer"', 'title:"c++ primer"']);
  });

  it("should_also_search_a_title_without_its_edition_and_leading_article", () => {
    expect(duplicateQueries({ title: "The C++ Programming Language, 4th Edition", authors: [] })).toEqual([
      'title:"The C Programming Language 4th Edition"',
      'title:"c++ programming language"',
    ]);
  });

  // The words search already finds every Book a longer text holding its words would.
  it("should_send_no_extra_search_for_a_sign_at_the_end_or_a_title_past_eight_words", () => {
    expect(duplicateQueries({ title: "Programming in C++", authors: [] })).toEqual(['title:"Programming in C"']);
    expect(duplicateQueries({ title: "one two three four five six seven eight nine", authors: [] })).toEqual([
      'title:"one two three four five six seven eight"',
    ]);
  });

  it("should_send_no_extra_search_for_a_leading_sign_or_a_yo", () => {
    expect(duplicateQueries({ title: "+Programming", authors: [] })).toEqual(['title:"Programming"']);
    expect(duplicateQueries({ title: "Ёлка", authors: [] })).toEqual(['title:"Ёлка"']);
  });

  it("should_send_no_extra_search_for_an_accented_title_or_one_of_signs_only", () => {
    expect(duplicateQueries({ title: "Pokémon: Gold", authors: [] })).toEqual([
      'title:"Pokemon Gold"',
      'title:"Pokémon"',
    ]);
    expect(duplicateQueries({ title: "+++", authors: [] })).toEqual([]);
  });
});

describe("candidateOf", () => {
  it("should_keep_the_fields_the_matcher_reads", () => {
    const book = aBook({ id: 9, title: "T", authors: ["A"], identifiers: { isbn: "1" }, published: "2020-01-01" });
    expect(candidateOf(book)).toEqual({
      id: 9,
      title: "T",
      authors: ["A"],
      identifiers: { isbn: "1" },
      pubdate: "2020-01-01",
    });
  });

  it("should_leave_out_a_missing_pubdate", () => {
    expect(candidateOf(aBook({ id: 9, title: "T" }))).not.toHaveProperty("pubdate");
  });
});

describe("findDuplicates", () => {
  it("should_match_a_slug_title_to_the_library_copy_of_its_edition", () => {
    const library = [candidate({ id: 210, title: "Learning Go, 2nd Edition", authors: ["Jon Bodner"] })];
    expect(findDuplicates({ title: "learning-go-2nd-edition", authors: [] }, library)).toEqual({
      of: [210],
      reason: "title",
    });
  });

  it("should_keep_another_edition_apart", () => {
    const library = [candidate({ id: 210, title: "Learning Go, 2nd Edition", authors: ["Jon Bodner"] })];
    expect(findDuplicates({ title: "Learning Go 1st Edition", authors: ["Jon Bodner"] }, library)).toBeUndefined();
  });

  it("should_match_an_isbn_10_to_its_isbn_13", () => {
    const library = [candidate({ id: 3, title: "Other", identifiers: { isbn: "978-0-306-40615-7" } })];
    expect(findDuplicates({ title: "X", authors: [], isbn: "0306406152" }, library)).toEqual({
      of: [3],
      reason: "isbn",
    });
  });

  it("should_name_every_match_once_ascending_with_the_isbn_reason_first", () => {
    const library = [
      candidate({ id: 9, title: "Dune", authors: ["Frank Herbert"] }),
      candidate({ id: 4, title: "Other", identifiers: { isbn: "9780306406157" } }),
      candidate({ id: 2, title: "Dune", identifiers: { isbn: "9780306406157" } }),
    ];
    expect(findDuplicates({ title: "Dune", authors: ["Frank Herbert"], isbn: "9780306406157" }, library)).toEqual({
      of: [2, 4, 9],
      reason: "isbn",
    });
  });

  it("should_find_none_among_no_candidates", () => {
    expect(findDuplicates({ title: "Dune", authors: [] }, [])).toBeUndefined();
  });
});

// The Duplicate rule (#487, Spec #483): which Books form Duplicate groups, after the edition split.
// Ported from calibre-mcp test/domain/curation/duplicates.test.ts (ADR-0017); the identical mode,
// mergeSafety, compareBooks and the least-safe-first order are gone (Spec Q1, Q2, Q3).
import { describe, expect, it } from "vitest";
import type { CandidateBook } from "../../../src/domain/book/normalize.js";
import { duplicateGroups, duplicateReason, pairVerdict } from "../../../src/domain/curation/duplicates.js";

type Book = CandidateBook;

function book(over: Partial<Book> = {}): Book {
  return { id: 1, title: "", authors: [], identifiers: {}, ...over };
}

describe("duplicateGroups", () => {
  it("groups books whose titles differ only in case and ignores singletons", () => {
    const books = [
      book({ id: 1, title: "Rust", authors: ["A"] }),
      book({ id: 2, title: "rust", authors: ["a"] }),
      book({ id: 3, title: "Go", authors: ["B"] }),
    ];
    const groups = duplicateGroups(books);
    expect(groups).toHaveLength(1);
    expect(groups[0]!.books.map((b) => b.id).sort((a, b) => a - b)).toEqual([1, 2]);
  });

  it("groups fuzzily", () => {
    const books = [
      book({ id: 1, title: "The Rust Programming Language", authors: ["A"] }),
      book({ id: 2, title: "Rust Programming Language: 2nd Ed", authors: ["A"] }),
    ];
    expect(duplicateGroups(books)).toHaveLength(1);
  });

  it("should_order_groups_by_their_lowest_id_and_books_inside_by_id", () => {
    const books = [
      book({ id: 9, title: "Safe", authors: ["A"] }),
      book({ id: 4, title: "Risky", authors: ["B"], identifiers: { isbn: "111" } }),
      book({ id: 2, title: "Safe", authors: ["A"] }),
      book({ id: 3, title: "Risky", authors: ["B"], identifiers: { isbn: "222" } }),
    ];
    expect(duplicateGroups(books).map((g) => g.books.map((b) => b.id))).toEqual([
      [2, 9],
      [3, 4],
    ]);
  });
});

// #241 repro (live library, 2026-10-30): non-Latin keys used to collapse to "|" / "|unknown".
describe("duplicateGroups with non-Latin metadata (#241)", () => {
  it("should_not_group_unrelated_russian_books", () => {
    const books = [
      book({ id: 1116, title: "Векторные базы данных: разработка и применение", authors: ["Ло Юнь"] }),
      book({ id: 1001, title: "Врата Европы. История Украины", authors: ["Сергей Николаевич Плохий"] }),
      book({ id: 1115, title: "Грокаем алгоритмы", authors: ["Адитья Бхаргава"] }),
      book({ id: 1176, title: "Чистый код", authors: ["Роберт Мартин"] }),
      book({ id: 1177, title: "Совершенный код", authors: ["Стив Макконнелл"] }),
      book({ id: 1053, title: "Паттерны проектирования", authors: ["Эрих Гамма"] }),
    ];
    expect(duplicateGroups(books)).toEqual([]);
  });

  it("should_not_group_different_cyrillic_titles_on_an_unknown_author", () => {
    const books = [
      book({ id: 1163, title: "Искусственный интеллект для чайников", authors: ["Unknown"] }),
      book({ id: 37, title: "Максимальная производительность архитектурные подходы", authors: ["Unknown"] }),
      book({ id: 1120, title: "Высоконагруженные приложения", authors: ["Unknown"] }),
      book({ id: 1060, title: "Изучаем Rust", authors: ["Unknown"] }),
    ];
    expect(duplicateGroups(books)).toEqual([]);
  });

  it("should_group_only_the_true_duplicate_volume_of_you_dont_know_js", () => {
    const books = [
      book({ id: 1152, title: "Вы не знаете JS: Асинхронная обработка и оптимизация", authors: ["Kyle Simpson"] }),
      book({ id: 682, title: "Вы не знаете JS Замыкания и объекты", authors: ["Kyle Simpson"] }),
      book({ id: 1154, title: "Вы не знаете JS. Замыкания и объекты", authors: ["Kyle Simpson"] }),
      book({ id: 1153, title: "Вы не знаете JS: Типы и грамматические конструкции", authors: ["Kyle Simpson"] }),
    ];
    const groups = duplicateGroups(books);
    const withClosures = groups.find((g) => g.books.some((b) => b.id === 682));
    expect(withClosures?.books.map((b) => b.id).sort()).toEqual([1154, 682]);
  });

  it("should_never_group_books_whose_title_normalizes_to_empty_on_author_alone", () => {
    const books = [
      book({ id: 1, title: "", authors: ["Unknown"] }),
      book({ id: 2, title: "???", authors: ["Unknown"] }),
      book({ id: 3, title: "«…»", authors: ["Unknown"] }),
      book({ id: 4, title: "", authors: [] }),
      book({ id: 5, title: "—", authors: [] }),
    ];
    expect(duplicateGroups(books)).toEqual([]);
  });
});

// #242: edition-aware similar grouping. A signal (edition number, title year, subtitle,
// pubdate year) only separates two books when BOTH carry it and the values differ.
const ids = (books: Book[]) =>
  duplicateGroups(books)
    .map((g) => g.books.map((b) => b.id).sort((x, y) => x - y))
    .sort((x, y) => x[0]! - y[0]!);

const pair = (a: string, b: string, authors = ["Robert Martin"]) =>
  ids([book({ id: 1, title: a, authors }), book({ id: 2, title: b, authors })]);

describe("duplicateGroups with editions (#242)", () => {
  it("should_group_a_title_with_an_edition_and_year_suffix_with_the_bare_title", () => {
    const authors = ["Mario Casciaro", "Luciano Mammino"];
    const books = [
      book({ id: 973, title: "Node.js Design Patterns", authors }),
      book({
        id: 143,
        title: "NodeJS Design Patterns 3rd Edition 2020",
        authors,
        pubdate: "2020-07-27T07:53:52+00:00",
      }),
    ];
    expect(ids(books)).toEqual([[143, 973]]);
  });

  it("should_not_group_editions_published_years_apart", () => {
    const books = [
      book({
        id: 974,
        title: "Designing Distributed Systems",
        authors: ["Brendan Burns"],
        pubdate: "2018-02-12T14:13:38+00:00",
      }),
      book({
        id: 757,
        title: "Designing Distributed Systems: Patterns and Paradigms for Scalable, Reliable Systems Using Kubernetes",
        authors: ["Brendan Burns"],
        identifiers: { isbn: "9781098156350" },
        pubdate: "2025-01-06T22:00:00+00:00",
      }),
    ];
    expect(ids(books)).toEqual([]);
  });

  it("should_not_group_database_systems_editions_with_different_isbns_and_years", () => {
    const books = [
      book({
        id: 823,
        title: "Database Systems",
        authors: ["Carlos. Coronel", "Steven Morris"],
        identifiers: { isbn: "9780357673034" },
        pubdate: "2022-12-14T22:00:00+00:00",
      }),
      book({
        id: 494,
        title: "Database Systems: Design, Implementation, & Management",
        authors: ["Carlos Coronel", "Steven Morris"],
        identifiers: { isbn: "9781337627900" },
        pubdate: "2017-12-31T22:00:00+00:00",
      }),
    ];
    expect(ids(books)).toEqual([]);
  });

  it("should_group_only_the_two_closures_volumes_of_you_dont_know_js", () => {
    const authors = ["Kyle Simpson"];
    const books = [
      book({
        id: 1152,
        title: "Вы не знаете JS: Асинхронная обработка и оптимизация",
        authors,
        pubdate: "2019-05-13T16:35:33+00:00",
      }),
      book({ id: 682, title: "Вы не знаете JS Замыкания и объекты", authors, identifiers: { isbn: "9785446112555" } }),
      book({ id: 1154, title: "Вы не знаете JS. Замыкания и объекты", authors }),
      book({ id: 1153, title: "Вы не знаете JS: Типы и грамматические конструкции", authors }),
    ];
    expect(ids(books)).toEqual([[682, 1154]]);
  });

  it.each([
    "Clean Architecture 3rd Edition",
    "Clean Architecture, Third Edition",
    "Clean Architecture 3e",
    "Clean Architecture (3rd ed.)",
    "Clean Architecture, 2nd ed.",
    "Clean Architecture: 2nd Edition",
    "Clean Architecture 3rd Edition 2020",
  ])("should_group_%s_with_the_bare_title", (title) => {
    expect(pair("Clean Architecture", title)).toEqual([[1, 2]]);
  });

  it.each([
    ["Чистая архитектура", "Чистая архитектура. 3-е издание"],
    ["Чистая архитектура", "Чистая архитектура, 2-е изд., перераб. и доп."],
    ["Чистая архитектура", "Чистая архитектура. Второе издание"],
    ["Чиста архітектура", "Чиста архітектура. 3-тє видання"],
    ["Чиста архітектура", "Чиста архітектура, друге видання"],
  ])("should_group_cyrillic_%s_with_%s", (a, b) => {
    expect(pair(a, b, ["Роберт Мартин"])).toEqual([[1, 2]]);
  });

  it.each([
    ["Clean Architecture 2nd Edition", "Clean Architecture 3rd Edition"],
    ["Clean Architecture, Second Edition", "Clean Architecture 3rd ed."],
    ["Clean Architecture 2e", "Clean Architecture (4th Edition)"],
    ["Чистая архитектура. 2-е издание", "Чистая архитектура. 3-е издание"],
    ["Чистая архитектура. Второе издание", "Чистая архитектура, 3-е изд."],
    ["Чиста архітектура, друге видання", "Чиста архітектура. 3-тє видання"],
  ])("should_not_group_different_editions_%s_and_%s", (a, b) => {
    expect(pair(a, b)).toEqual([]);
  });

  it("should_group_the_same_edition_across_spellings", () => {
    const books = [
      book({ id: 1, title: "Clean Architecture 2nd Edition", authors: ["A"] }),
      book({ id: 2, title: "Clean Architecture, Second Edition", authors: ["A"] }),
      book({ id: 3, title: "Clean Architecture 2e", authors: ["A"] }),
    ];
    expect(ids(books)).toEqual([[1, 2, 3]]);
  });

  it.each([
    ["Python 3", "Python 2"],
    ["Web 2.0", "Web 3.0"],
    ["C++20", "C++17"],
    ["Excel 2019", "Excel 2016"],
  ])("should_keep_title_digits_so_%s_and_%s_differ", (a, b) => {
    expect(pair(a, b)).toEqual([]);
  });

  it("should_not_let_edition_parsing_eat_the_version_in_python_3", () => {
    expect(pair("Python 3 Object-Oriented Programming", "Python 3 Object-Oriented Programming 3rd Edition")).toEqual([
      [1, 2],
    ]);
  });

  it("should_not_group_python_3_with_python_2_when_both_carry_the_same_edition", () => {
    expect(pair("Python 3 Programming, 2nd Edition", "Python 2 Programming, 2nd Edition")).toEqual([]);
  });

  it("should_keep_a_title_that_is_only_a_year", () => {
    expect(pair("1984", "1984", ["George Orwell"])).toEqual([[1, 2]]);
  });

  it("should_not_group_a_year_only_title_with_a_different_year", () => {
    expect(pair("1984", "1985", ["George Orwell"])).toEqual([]);
  });

  it("should_group_close_pubdates_and_ignore_the_undefined_date_sentinel", () => {
    const books = [
      book({ id: 1, title: "Refactoring", authors: ["Martin Fowler"], pubdate: "2020-03-01T00:00:00+00:00" }),
      book({ id: 2, title: "Refactoring", authors: ["Martin Fowler"], pubdate: "2021-01-01T00:00:00+00:00" }),
      book({ id: 3, title: "Refactoring", authors: ["Martin Fowler"], pubdate: "0101-01-01T00:00:00+00:00" }),
    ];
    expect(ids(books)).toEqual([[1, 2, 3]]);
  });

  it("should_split_same_title_books_whose_pubdates_are_two_or_more_years_apart", () => {
    const books = [
      book({ id: 1, title: "Refactoring", authors: ["Martin Fowler"], pubdate: "1999-07-08T00:00:00+00:00" }),
      book({ id: 2, title: "Refactoring", authors: ["Martin Fowler"], pubdate: "2018-11-20T00:00:00+00:00" }),
    ];
    expect(ids(books)).toEqual([]);
  });

  it("should_still_group_a_bare_title_with_a_subtitled_one", () => {
    expect(pair("Clean Code", "Clean Code: A Handbook of Agile Software Craftsmanship")).toEqual([[1, 2]]);
  });

  it("should_never_put_two_different_explicit_editions_in_one_group", () => {
    const books = [
      book({ id: 1, title: "Clean Architecture", authors: ["A"] }),
      book({ id: 2, title: "Clean Architecture 2nd Edition", authors: ["A"] }),
      book({ id: 3, title: "Clean Architecture 3rd Edition", authors: ["A"] }),
    ];
    const both = ids(books).some((g) => g.includes(2) && g.includes(3));
    expect(both).toBe(false);
  });
});

// #487: the one Duplicate rule also groups by ISBN and keeps the add-time check's signals.
describe("duplicateGroups by the add-time rule (#487)", () => {
  it("should_group_an_isbn_10_and_its_isbn_13_with_different_titles_as_same", () => {
    const books = [
      book({ id: 327, title: "Clean Code", authors: ["Robert C. Martin"], identifiers: { isbn: "0306406152" } }),
      book({
        id: 1429,
        title: "Agile Craftsmanship",
        authors: ["Bob Martin"],
        identifiers: { isbn: "978-0-306-40615-7" },
      }),
    ];
    expect(duplicateGroups(books).map((g) => [g.books.map((b) => b.id), g.verdict])).toEqual([[[327, 1429], "same"]]);
  });

  it("should_group_a_book_without_authors_by_its_title_and_drop_its_pubdate", () => {
    const books = [
      book({ id: 1, title: "Clean Code", authors: ["Robert C. Martin"], pubdate: "2008-08-01T00:00:00+00:00" }),
      book({ id: 2, title: "Clean Code", authors: [], pubdate: "2024-01-01T00:00:00+00:00" }),
    ];
    expect(ids(books)).toEqual([[1, 2]]);
  });

  it("should_read_a_filename_slug_as_spaces", () => {
    const books = [
      book({ id: 210, title: "Learning Go, 2nd Edition", authors: ["Jon Bodner"] }),
      book({ id: 1270, title: "learning-go-2nd-edition" }),
    ];
    expect(ids(books)).toEqual([[210, 1270]]);
  });

  it("should_not_let_a_book_without_authors_bridge_two_authors_works", () => {
    const books = [
      book({ id: 1, title: "Patterns", authors: ["A"] }),
      book({ id: 2, title: "Patterns", authors: [] }),
      book({ id: 3, title: "Patterns", authors: ["B"] }),
    ];
    expect(ids(books)).toEqual([[1, 2]]);
  });

  it("should_not_let_an_isbn_copy_bridge_two_named_editions", () => {
    const books = [
      book({ id: 1, title: "Go 3rd Edition", authors: ["A"] }),
      book({ id: 2, title: "Go", authors: ["A"], identifiers: { isbn: "9780306406157" } }),
      book({ id: 3, title: "Go 2nd Edition", authors: ["A"], identifiers: { isbn: "9780306406157" } }),
    ];
    const both = ids(books).some((g) => g.includes(1) && g.includes(3));
    expect(both).toBe(false);
  });

  it("should_read_a_group_joined_through_a_retitled_isbn_copy_as_different", () => {
    const books = [
      book({ id: 1, title: "Foo", authors: ["A"], identifiers: { isbn: "9780306406157" } }),
      book({ id: 2, title: "Bar", authors: ["A"], identifiers: { isbn: "9780306406157" } }),
      book({ id: 3, title: "Foo", authors: ["A"] }),
    ];
    expect(duplicateGroups(books).map((g) => [g.books.map((b) => b.id), g.verdict])).toEqual([
      [[1, 2, 3], "different"],
    ]);
  });

  it("should_find_no_groups_among_no_books", () => {
    expect(duplicateGroups([])).toEqual([]);
  });
});

describe("duplicateReason (#487)", () => {
  it("should_name_the_isbn_for_an_isbn_10_and_its_isbn_13", () => {
    const a = book({ id: 1, title: "X", identifiers: { isbn: "0-306-40615-2" } });
    const b = book({ id: 2, title: "Y", identifiers: { isbn: "9780306406157" } });
    expect(duplicateReason(a, b)).toBe("isbn");
  });

  it("should_name_the_isbn_before_the_title", () => {
    const a = book({ id: 1, title: "Dune", authors: ["F"], identifiers: { isbn: "9780306406157" } });
    expect(duplicateReason(a, { ...a, id: 2 })).toBe("isbn");
  });

  it("should_name_the_title_for_the_same_work", () => {
    expect(
      duplicateReason(book({ id: 1, title: "Dune", authors: ["F"] }), book({ id: 2, title: "DUNE", authors: ["F"] })),
    ).toBe("title");
  });

  it("should_not_match_two_empty_isbns", () => {
    const a = book({ id: 1, title: "X", identifiers: { isbn: "" } });
    expect(duplicateReason(a, book({ id: 2, title: "Y", identifiers: { isbn: " " } }))).toBeUndefined();
  });

  it("should_keep_two_named_editions_apart", () => {
    expect(
      duplicateReason(
        book({ id: 1, title: "Go 2nd Edition", authors: ["A"] }),
        book({ id: 2, title: "Go 3rd Edition", authors: ["A"] }),
      ),
    ).toBeUndefined();
  });
});

// #487 (mutation run): the edition split's seeding and the ISBN units, pinned on their own.
describe("duplicateGroups edition split and ISBN units (#487)", () => {
  it("should_never_match_a_title_without_words", () => {
    expect(
      duplicateReason(book({ id: 1, title: "Go", authors: ["A"] }), book({ id: 2, title: "???", authors: ["A"] })),
    ).toBeUndefined();
  });

  it("should_group_a_book_without_authors_that_comes_first", () => {
    const books = [
      book({ id: 1, title: "Clean Code" }),
      book({ id: 2, title: "Clean Code", authors: ["Robert C. Martin"] }),
    ];
    expect(ids(books)).toEqual([[1, 2]]);
  });

  it("should_keep_a_wordless_title_in_the_group_of_its_isbn", () => {
    const books = [
      book({ id: 1, title: "Go", authors: ["A"], identifiers: { isbn: "9780306406157" } }),
      book({ id: 2, title: "???", identifiers: { isbn: "9780306406157" } }),
      book({ id: 3, title: "Go", authors: ["A"] }),
    ];
    expect(ids(books)).toEqual([[1, 2, 3]]);
  });

  it("should_join_a_book_through_one_isbn_twin_whatever_the_other_twins_pubdate", () => {
    const books = [
      book({ id: 1, title: "Foo", authors: ["A"], identifiers: { isbn: "9780306406157" } }),
      book({
        id: 2,
        title: "Bar",
        authors: ["A"],
        identifiers: { isbn: "9780306406157" },
        pubdate: "2010-01-01T00:00:00+00:00",
      }),
      book({ id: 3, title: "Foo", authors: ["A"], pubdate: "2020-01-01T00:00:00+00:00" }),
    ];
    expect(ids(books)).toEqual([[1, 2, 3]]);
  });

  it("should_join_a_unit_when_only_one_of_its_books_is_the_same_work", () => {
    const books = [
      book({ id: 1, title: "Foo", authors: ["A"] }),
      book({ id: 2, title: "Foo", authors: ["A"], identifiers: { isbn: "9780306406157" } }),
      book({ id: 3, title: "Bar", authors: ["A"], identifiers: { isbn: "9780306406157" } }),
    ];
    expect(ids(books)).toEqual([[1, 2, 3]]);
  });

  it("should_seed_clusters_with_the_most_specific_books", () => {
    const books = [
      book({ id: 1, title: "Go", authors: ["A"], pubdate: "2010-01-01T00:00:00+00:00" }),
      book({ id: 2, title: "Go 2nd Edition", authors: ["A"] }),
      book({ id: 3, title: "Go 2nd Edition", authors: ["A"], pubdate: "2020-01-01T00:00:00+00:00" }),
    ];
    expect(ids(books)).toEqual([[2, 3]]);
  });

  it("should_seed_an_isbn_unit_by_its_most_specific_book", () => {
    const books = [
      book({ id: 1, title: "Go", authors: ["A"], pubdate: "2010-01-01T00:00:00+00:00" }),
      book({ id: 2, title: "Go 2nd Edition", authors: ["A"] }),
      book({
        id: 3,
        title: "Go 2nd Edition",
        authors: ["A"],
        identifiers: { isbn: "9780306406157" },
        pubdate: "2020-01-01T00:00:00+00:00",
      }),
      book({ id: 5, title: "Go", authors: ["A"], identifiers: { isbn: "9780306406157" } }),
    ];
    expect(duplicateGroups(books).map((g) => [g.books.map((b) => b.id), g.verdict])).toEqual([[[2, 3, 5], "edition?"]]);
  });

  it("should_order_groups_by_lowest_id_when_a_later_group_seeds_first", () => {
    const books = [
      book({ id: 5, title: "Go 2nd Edition", authors: ["A"] }),
      book({ id: 6, title: "Go 2nd Edition", authors: ["A"] }),
      book({ id: 1, title: "Rust", authors: ["B"] }),
      book({ id: 2, title: "Rust", authors: ["B"] }),
    ];
    expect(duplicateGroups(books).map((g) => g.books.map((b) => b.id))).toEqual([
      [1, 2],
      [5, 6],
    ]);
  });
});

// #487 (review): an ISBN twin naming another edition keeps its unit out of a named edition's group.
describe("duplicateGroups named editions through an ISBN twin (#487)", () => {
  it("should_keep_a_unit_whose_twin_names_another_edition_apart", () => {
    const books = [
      book({ id: 1, title: "Foo 2nd Edition", authors: ["A"] }),
      book({ id: 2, title: "Foo 2nd Edition", authors: ["A"], identifiers: { isbn: "9780306406157" } }),
      book({ id: 3, title: "Bar 3rd Edition", authors: ["A"], identifiers: { isbn: "9780306406157" } }),
    ];
    expect(ids(books)).toEqual([[2, 3]]);
  });
});

// #811: "+" and "#" are part of a title, so C, C++ and C# name three works.
describe("the Duplicate rule on titles with + and # (#811)", () => {
  const authors = ["Stephen Prata"];
  const titled = (a: string, b: string) =>
    [book({ id: 1, title: a, authors }), book({ id: 2, title: b, authors })] as const;

  it.each([
    ["C Primer Plus", "C++ Primer Plus"],
    ["C Primer Plus", "C# Primer Plus"],
    ["C++ Primer Plus", "C# Primer Plus"],
    ["Data Structures: The C Way", "Data Structures: The C++ Way"],
    ["Data Structures: The C Way", "Data Structures: The C# Way"],
    ["Data Structures: The C++ Way", "Data Structures: The C# Way"],
    ["c-primer-plus", "c++-primer-plus"],
  ])("should_tell_%s_from_%s", (a, b) => {
    const [x, y] = titled(a, b);
    expect([duplicateReason(x, y), pairVerdict(x, y), duplicateGroups([x, y])]).toEqual([undefined, "different", []]);
  });

  it.each([
    ["C++ Primer", "c++  primer", "same"],
    ["C# in Depth", "c# In  Depth", "same"],
    ["C++ Primer", "C++ Primer: A Tutorial", "same"],
    ["C++ Primer", "C++ Primer, 5th Edition", "edition?"],
    ["C++ Primer, 5th Edition", "c++-primer-5th-edition", "same"],
    ["Data Structures: The C++ Way", "Data Structures: the c++  way", "same"],
  ])("should_find_the_copy_of_%s_titled_%s", (a, b, verdict) => {
    const [x, y] = titled(a, b);
    expect([duplicateReason(x, y), pairVerdict(x, y)]).toEqual(["title", verdict]);
  });

  it("should_call_two_books_with_one_isbn_duplicates_whatever_their_titles", () => {
    const [x, y] = titled("C Primer Plus", "C++ Primer Plus").map((b) => ({
      ...b,
      identifiers: { isbn: "9780306406157" },
    }));
    expect([duplicateReason(x!, y!), pairVerdict(x!, y!)]).toEqual(["isbn", "same"]);
  });

  it("should_never_compare_titles_of_signs_alone", () => {
    const [x, y] = titled("++", "++");
    expect([duplicateReason(x, y), pairVerdict(x, y)]).toEqual([undefined, "different"]);
  });

  it("should_read_a_subtitle_of_signs_alone_as_none", () => {
    const [x, y] = titled("C++ Primer: ##", "C++ Primer: A Tutorial");
    expect(pairVerdict(x, y)).toBe("same");
  });
});

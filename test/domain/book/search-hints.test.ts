// Domain seam (#464): the Search hints of an expression, as ADR-0042 asks. How Calibre reads each form
// was checked with its own parser (calibre.utils.search_query_parser, 9.20).
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { z } from "zod";
import { needsLibraryTerms, searchHint, searchHints } from "../../../src/domain/book/search-hints.js";
import { recordingFileName } from "../../fakes/record-targets.js";

/** The search terms the Test library reports: Calibre's standard ones and its custom columns. */
const INIT = "/interface-data/init?library_id=test-library&num=0";
const Recording = z.looseObject({
  json: z.looseObject({
    field_metadata: z.record(z.string(), z.looseObject({ search_terms: z.array(z.string()), is_custom: z.boolean() })),
  }),
});
const file = new URL(`../../fixtures/content-server/${recordingFileName(INIT)}.json`, import.meta.url);
const recorded = Recording.parse(JSON.parse(readFileSync(file, "utf8"))).json.field_metadata;
const LIBRARY_TERMS = Object.values(recorded).flatMap((field) => field.search_terms);

const MAIN_FIELDS =
  "The main Fields are title:, authors:, tags:, series:, publisher:, pubdate:, date:, rating:, languages:, identifiers:, comments:.";

const unknown = (word: string, term: string, names: string): string =>
  `\`${word}:\` is not a Field this server can see, so Calibre searched "${term}" as text in every Field. ${names}`;

/** The hints of an expression that found no Book in the Test library. */
const hints = (query: string, total = 0, terms: readonly string[] = LIBRARY_TERMS) =>
  searchHints({ query, total }, terms);

describe("searchHints: a word that names no Field", () => {
  it("names pubdate for year, never date", () => {
    expect(hints("year:2020")).toEqual([unknown("year", "year:2020", "Nearest: pubdate:.")]);
  });

  it("hints at any total, as the other half of an `or` found the Books", () => {
    expect(hints("genre:fantasy or tags:fantasy", 12)).toEqual([unknown("genre", "genre:fantasy", "Nearest: tags:.")]);
  });

  it("names the Field a typo meant", () => {
    expect(hints("autors:Tolkien")).toEqual([unknown("autors", "autors:Tolkien", "Nearest: authors:.")]);
  });

  it.each([
    ["published", "pubdate:, publisher:."],
    ["publication", "pubdate:."],
    ["subject", "tags:."],
    ["topic", "tags:."],
    ["added", "date:."],
    ["lang", "languages:."],
    ["Genre", "tags:."],
  ])("names the nearest Fields for %s", (word, names) => {
    expect(hints(`${word}:x`)).toEqual([unknown(word, `${word}:x`, `Nearest: ${names}`)]);
  });

  it("lists the main Fields when no name is near", () => {
    expect(hints("doi:10.1000/182")).toEqual([unknown("doi", "doi:10.1000/182", MAIN_FIELDS)]);
  });

  it("names at most 3 Fields, the closest first", () => {
    const terms = [...LIBRARY_TERMS, "#abcd", "#abce", "#abcf", "#abcg"];
    expect(hints("#abc:x", 0, terms)).toEqual([unknown("#abc", "#abc:x", "Nearest: #abcd:, #abce:, #abcf:.")]);
  });

  it("never offers template, which this server refuses", () => {
    expect(hints("templat:x")).toEqual([unknown("templat", "templat:x", MAIN_FIELDS)]);
  });

  it("gives one line per word, each word once", () => {
    expect(hints("year:2020 or genre:x or YEAR:2021")).toEqual([
      unknown("year", "year:2020", "Nearest: pubdate:."),
      unknown("genre", "genre:x", "Nearest: tags:."),
    ]);
  });

  it("reads a word inside parentheses and after not", () => {
    expect(hints("not (year:2020)")).toEqual([unknown("year", "year:2020", "Nearest: pubdate:.")]);
  });

  it("says Calibre searched the word alone when its value is quoted apart", () => {
    expect(hints('year:"2020"')).toEqual([unknown("year", "year:", "Nearest: pubdate:.")]);
  });

  it.each([
    ['"year:2020"'],
    ['title:"a: b"'],
    ['"""year:2020"""'],
    ['comments:"""a "b: c" d"""'],
    [":2020"],
    ["tolkien"],
    ["Tags:x AND isbn:9780000000002 or vl:Work or search:x or all:y"],
  ])("says nothing for %s", (query) => {
    expect(hints(query)).toEqual([]);
  });

  it("hints a word of one letter too", () => {
    expect(hints("q:x")).toEqual([expect.stringMatching(/^`q:` is not a Field/)]);
  });

  it("shows the term after a super-quoted value as written", () => {
    expect(hints('comments:"""a longer value""" year:2020')).toEqual([
      unknown("year", "year:2020", "Nearest: pubdate:."),
    ]);
  });

  it("puts a closer spelling before a farther one, whatever the Library's order", () => {
    const terms = [...LIBRARY_TERMS, "#abcxy", "#abcde"];
    expect(hints("#abcd:x", 0, terms)).toEqual([unknown("#abcd", "#abcd:x", "Nearest: #abcde:, #abcxy:.")]);
  });

  it("keeps two columns of the Library that differ by an s", () => {
    const terms = [...LIBRARY_TERMS, "#note", "#notes"];
    expect(hints("#nots:x", 0, terms)).toEqual([unknown("#nots", "#nots:x", "Nearest: #note:, #notes:.")]);
  });

  it("shows a super-quoted value as the text Calibre searched", () => {
    expect(hints('genre:"""sci fi"""')).toEqual([unknown("genre", "genre:sci fi", "Nearest: tags:.")]);
  });

  it("knows a custom column the Library has", () => {
    expect(hints("#shelf:read")).toEqual([]);
  });

  it("hints a custom column the Library lacks", () => {
    const without = LIBRARY_TERMS.filter((term) => term !== "#shelf");
    expect(hints("#shelf:read", 0, without)).toEqual([unknown("#shelf", "#shelf:read", MAIN_FIELDS)]);
  });

  it("reads a user category with a space in its name as one word, as Calibre does", () => {
    expect(hints("@My Books:Dune", 0, [...LIBRARY_TERMS, "@My Books", "@my books"])).toEqual([]);
  });

  it("says nothing without the Library's search terms, as when their read failed", () => {
    expect(searchHints({ query: "genre:x", total: 0 }, undefined)).toEqual([]);
  });

  it("gives the unclosed quote first, then the word before it", () => {
    const query = 'genre:x title:"detective';
    expect(hints(query)).toEqual([searchHint(query, 0), unknown("genre", "genre:x", "Nearest: tags:.")]);
    expect(searchHint(query, 0)).toMatch(/unclosed quote/);
  });

  it("reads no Field after an unclosed quote, as Calibre does", () => {
    expect(hints('title:"detective genre:x')).toEqual([searchHint('title:"detective genre:x', 0)]);
  });
});

describe("searchHints: a short word gets fewer spelling neighbours (#636)", () => {
  it.each([
    ["C: programming", "C"],
    ["go: x", "go"],
    ["r: stats", "r"],
    ["ai: ethics", "ai"],
  ])("lists the main Fields for %s", (query, word) => {
    expect(hints(query)).toEqual([unknown(word, `${word}:`, MAIN_FIELDS)]);
  });

  it.each([
    ["tite", "title:."],
    ["tga", "tag:."],
    ["titel", "title:."],
    ["isbm", "isbn:."],
    ["pubdat", "pubdate:."],
    ["year", "pubdate:."],
    ["lang", "languages:."],
  ])("names the nearest Fields for %s", (word, names) => {
    expect(hints(`${word}:x`)).toEqual([unknown(word, `${word}:x`, `Nearest: ${names}`)]);
  });

  it("lists the main Fields for doi", () => {
    expect(hints("doi:10.1000/x")).toEqual([unknown("doi", "doi:10.1000/x", MAIN_FIELDS)]);
  });

  it("starts spelling neighbours at 3 letters", () => {
    expect(hints("ta:x")).toEqual([unknown("ta", "ta:x", MAIN_FIELDS)]);
    expect(hints("tak:x")).toEqual([unknown("tak", "tak:x", "Nearest: tag:.")]);
  });

  it("allows 2 edits from 5 letters, not at 4", () => {
    const terms = [...LIBRARY_TERMS, "#abxy"];
    expect(hints("#abc:x", 0, terms)).toEqual([unknown("#abc", "#abc:x", MAIN_FIELDS)]);
    expect(hints("#abcd:x", 0, terms)).toEqual([unknown("#abcd", "#abcd:x", "Nearest: #abxy:.")]);
  });
});

describe("searchHints: the spelling budget, beyond the first cases (#636)", () => {
  it("names a Field 2 edits from a word of 5 letters", () => {
    expect(hints("autrs:x")).toEqual([unknown("autrs", "autrs:x", "Nearest: authors:.")]);
  });

  it("counts a swap only when both letters changed places", () => {
    expect(hints("toa:x")).toEqual([unknown("toa", "toa:x", MAIN_FIELDS)]);
  });
});

const filler = (names: string): string =>
  `Every word must appear somewhere in a Book's metadata, so ${names} narrowed this search. Drop them, or search inside Book text with calibre_search_full_text.`;

describe("searchHints: filler words with no Field (#466)", () => {
  it("names the filler words of a topic sentence, at any total", () => {
    expect(hints("books about distributed systems", 6)).toEqual([filler("`books`, `about`")]);
    expect(hints("books about distributed systems", 0)).toEqual([filler("`books`, `about`")]);
  });

  it("says nothing of a search without filler words", () => {
    expect(hints("distributed systems", 125)).toEqual([]);
  });

  it("does not count a quoted phrase as filler words", () => {
    expect(hints('"the hobbit"', 3)).toEqual([]);
  });

  it("says nothing when the expression has a location term", () => {
    expect(hints("title:the hobbit", 3)).toEqual([]);
    expect(hints("the tags:fantasy", 3)).toEqual([]);
  });

  it("hints a lone filler word, each word once, in any case", () => {
    expect(hints("about", 40)).toEqual([filler("`about`")]);
    expect(hints("Books about the BOOKS", 2)).toEqual([filler("`books`, `about`, `the`")]);
  });

  it("says nothing of a Cyrillic query", () => {
    expect(hints("книги про розподілені системи", 3)).toEqual([]);
  });

  it("reads no filler word after an unclosed quote, where Calibre searches literally", () => {
    expect(hints('books "about', 0)).toEqual([searchHint('books "about', 0), filler("`books`")]);
    expect(hints('"about books', 0)).toEqual([searchHint('"about books', 0)]);
  });

  it("gives the unclosed quote first, then the filler words", () => {
    const query = 'books about "dune';
    expect(hints(query)).toEqual([searchHint(query, 0), filler("`books`, `about`")]);
  });

  it("puts the filler words after a doubled backslash in a super-quoted regex", () => {
    const query = String.raw`about """~\\(x"""`;
    expect(hints(query)).toEqual([expect.stringMatching(/^Inside """/), filler("`about`")]);
  });
});

describe("needsLibraryTerms", () => {
  it("answers every standard term Calibre reports without the Library", () => {
    const standard = Object.values(recorded).flatMap((field) => (field.is_custom ? [] : field.search_terms));
    // A series column's index is the one custom term Calibre does not mark as custom.
    const builtIn = standard.filter((term) => !term.startsWith("#"));
    expect(builtIn.length).toBeGreaterThan(25);
    expect(needsLibraryTerms(builtIn.map((term) => `${term}:x`).join(" "))).toBe(false);
    expect(needsLibraryTerms("all:x search:y vl:z")).toBe(false);
  });

  it.each([["#shelf:read"], ["@Reading:x"], ["genre:x"]])("asks the Library about %s", (query) => {
    expect(needsLibraryTerms(query)).toBe(true);
  });
});

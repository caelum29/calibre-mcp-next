// The Old server's merge rules and their tests (ADR-0017, #493, #495): where each Format goes and which
// Fields change, custom columns among them.
import { describe, expect, it } from "vitest";
import type { CustomField } from "../../../src/domain/book/book.js";
import { mergeBuiltinMetadata, mergeCustomMetadata, planFormatMoves } from "../../../src/domain/write/merge-rules.js";
import { aBook } from "../../fakes/builders.js";
import { testLibraryColumns } from "../../fakes/test-library-columns.js";

const book = (over: Parameters<typeof aBook>[0] = {}) =>
  aBook({ id: 1, title: "T", authors: ["A"], formats: [], ...over });

describe("planFormatMoves", () => {
  it("moves formats the target lacks and drops ones it already has", () => {
    const target = book({ id: 10, formats: ["epub"] });
    const src = book({ id: 12, formats: ["pdf", "epub"] });
    expect(planFormatMoves(target, [src])).toEqual([
      { format: "pdf", sourceId: 12, action: "moves" },
      { format: "epub", sourceId: 12, action: "dropped" },
    ]);
  });

  it("first source wins among sources offering the same format", () => {
    const target = book({ id: 10, formats: [] });
    const s1 = book({ id: 11, formats: ["pdf"] });
    const s2 = book({ id: 12, formats: ["pdf"] });
    expect(planFormatMoves(target, [s1, s2])).toEqual([
      { format: "pdf", sourceId: 11, action: "moves" },
      { format: "pdf", sourceId: 12, action: "dropped" },
    ]);
  });
});

describe("mergeBuiltinMetadata", () => {
  it("fills empty fields from the first source that has them", () => {
    const target = book({ authors: ["Unknown"], rating: 0 });
    const s1 = book({ id: 2, authors: ["Unknown"], publisher: "PubA" });
    const s2 = book({ id: 3, authors: ["Real Author"], rating: 4 });
    const changes = mergeBuiltinMetadata(target, [s1, s2]);
    expect(changes.publisher).toBe("PubA");
    expect(changes.authors).toEqual(["Real Author"]);
    expect(changes.rating).toBe(4);
  });

  it("does not overwrite fields the target already has", () => {
    const target = book({ publisher: "Mine", rating: 5, series: { name: "S", index: 1 }, comments: "c" });
    const src = book({ id: 2, publisher: "Other", rating: 1, series: { name: "X", index: 1 }, comments: "c" });
    const changes = mergeBuiltinMetadata(target, [src]);
    expect(changes.publisher).toBeUndefined();
    expect(changes.rating).toBeUndefined();
    expect(changes.series).toBeUndefined();
    expect(changes.comments).toBeUndefined();
  });

  // Calibre's 0101-01-01 for no date reads as no date in the adapter (book-json.ts)
  it("fills a missing pubdate, with its calendar day", () => {
    const target = book();
    const src = book({ id: 2, published: "2020-05-01T00:00:00+00:00" });
    expect(mergeBuiltinMetadata(target, [src]).pubdate).toBe("2020-05-01");
  });

  it("fills series together with its index", () => {
    const target = book();
    const src = book({ id: 2, series: { name: "Saga", index: 3 } });
    const changes = mergeBuiltinMetadata(target, [src]);
    expect(changes.series).toBe("Saga");
    expect(changes.series_index).toBe(3);
  });

  it("unions tags preserving target order first", () => {
    const target = book({ tags: ["b", "a"] });
    const src = book({ id: 2, tags: ["A", "c"] });
    expect(mergeBuiltinMetadata(target, [src]).tags).toEqual(["b", "a", "c"]);
  });

  it("concatenates distinct comments with a blank line, skipping ones identical to the target's", () => {
    const target = book({ comments: "dest" });
    const s1 = book({ id: 2, comments: "dest" });
    const s2 = book({ id: 3, comments: "src" });
    expect(mergeBuiltinMetadata(target, [s1, s2]).comments).toBe("dest\n\nsrc");
  });

  it("unions identifiers with target precedence on conflicting schemes", () => {
    const target = book({ identifiers: { isbn: "111" } });
    const src = book({ id: 2, identifiers: { isbn: "222", doi: "d1" } });
    expect(mergeBuiltinMetadata(target, [src]).identifiers).toEqual({ isbn: "111", doi: "d1" });
  });

  it("returns no change when nothing differs", () => {
    const target = book({ tags: ["a"], identifiers: { isbn: "1" }, comments: "c" });
    const src = book({ id: 2, tags: ["a"], identifiers: { isbn: "1" }, comments: "c" });
    expect(mergeBuiltinMetadata(target, [src])).toEqual({});
  });
});

const field = (over: Partial<CustomField>): CustomField => ({
  key: "#x",
  name: "X",
  datatype: "text",
  value: null,
  ...over,
});

describe("mergeCustomMetadata", () => {
  it("unions multi-value columns (replace-wholesale means the union is computed here)", () => {
    const target = [field({ key: "#m", separator: ",", value: ["a"] })];
    const src = [[field({ key: "#m", separator: ",", value: ["a", "b"] })]];
    expect(mergeCustomMetadata(target, src)).toEqual({ "#m": ["a", "b"] });
  });

  it("fills empty scalar columns and encodes per datatype", () => {
    const target = [
      field({ key: "#b", datatype: "bool", value: null }),
      field({ key: "#s", datatype: "series", value: null }),
      field({ key: "#i", datatype: "int", value: null }),
    ];
    const src = [
      [
        field({ key: "#b", datatype: "bool", value: true }),
        field({ key: "#s", datatype: "series", value: "Saga", index: 2 }),
        field({ key: "#i", datatype: "int", value: 42 }),
      ],
    ];
    expect(mergeCustomMetadata(target, src)).toEqual({ "#b": true, "#s": "Saga [2]", "#i": 42 });
  });

  it("keeps a false bool on the target (false is a value, not empty)", () => {
    const target = [field({ key: "#b", datatype: "bool", value: false })];
    const src = [[field({ key: "#b", datatype: "bool", value: true })]];
    expect(mergeCustomMetadata(target, src)).toEqual({});
  });

  it("concatenates comments-type columns", () => {
    const target = [field({ key: "#c", datatype: "comments", value: "one" })];
    const src = [[field({ key: "#c", datatype: "comments", value: "two" })]];
    expect(mergeCustomMetadata(target, src)).toEqual({ "#c": "one\n\ntwo" });
  });

  it("skips composite (computed) columns", () => {
    const target = [field({ key: "#comp", datatype: "composite", value: null })];
    const src = [[field({ key: "#comp", datatype: "composite", value: "computed" })]];
    expect(mergeCustomMetadata(target, src)).toEqual({});
  });
});

const columnsOf = (id: number) => testLibraryColumns(id, "T");

describe("mergeCustomMetadata on the Test library's columns", () => {
  // docs/test-library.md, "Custom columns": Book 21 has no value, Book 3 has one of each type
  it("fills each empty column with the value set-fields stores as it is, a date as its instant", () => {
    expect(mergeCustomMetadata(columnsOf(21), [columnsOf(3)])).toEqual({
      "#my_rating": 4.5,
      "#owned": true,
      "#price": 9.99,
      "#progress": 307,
      "#read": "2026-01-14T22:00:00+00:00",
      "#reading_list": "Classics [1]",
      "#review": "Holmes at his best.",
      "#shelf": "Detective shelf",
      "#status": "done",
    });
  });

  it("changes no column the Target Book has a value in, a 0 and a no among them, but for the long text", () => {
    expect(Object.keys(mergeCustomMetadata(columnsOf(12), [columnsOf(3)]))).toEqual(["#review", "#shelf"]);
    expect(Object.keys(mergeCustomMetadata(columnsOf(8), [columnsOf(3)]))).toEqual(["#review", "#shelf"]);
  });

  it("takes each value from the first Source Book that has one", () => {
    const changes = mergeCustomMetadata(columnsOf(21), [columnsOf(10), columnsOf(8), columnsOf(3)]);
    expect(changes).toMatchObject({ "#shelf": "Detective shelf", "#progress": 120, "#reading_list": "Classics [2]" });
  });
});

const rating = (value: number) => [field({ key: "#r", datatype: "rating", value })];
const text = (value: string | null) => [field({ key: "#t", value })];
const review = (value: string | null) => [field({ key: "#c", datatype: "comments", value })];
const genre = (...value: string[]) => [field({ key: "#g", separator: ",", value })];
const list = (value: string | null) => [field({ key: "#s", datatype: "series", value })];

describe("mergeCustomMetadata: what counts as empty and as already there", () => {
  // Calibre keeps an unrated Book's rating as 0 stars (#429)
  it("reads a custom rating of 0 as empty, on both sides", () => {
    expect(mergeCustomMetadata(rating(0), [rating(0), rating(4)])).toEqual({ "#r": 4 });
    expect(mergeCustomMetadata(rating(0), [rating(0)])).toEqual({});
  });

  it("reads a blank text as empty", () => {
    expect(mergeCustomMetadata(text(" "), [text(""), text("x")])).toEqual({ "#t": "x" });
  });

  it("gives a series without a number by its name", () => {
    expect(mergeCustomMetadata(list(null), [list("Saga")])).toEqual({ "#s": "Saga" });
  });

  it("adds each value of several once, ignoring case, in the Source Books' order", () => {
    expect(mergeCustomMetadata(genre("b", "a"), [genre("A", "c"), genre("C", "d")])).toEqual({
      "#g": ["b", "a", "c", "d"],
    });
    expect(mergeCustomMetadata(genre("b", "a"), [genre("A")])).toEqual({});
  });

  // A merge that stopped before the trash left it there, and its re-run must not add it again (ADR-0043)
  it("adds no long text the Target Book's already holds, and no blank one", () => {
    expect(mergeCustomMetadata(review("mine\n\ntheirs\n\nlast"), [review("theirs\n"), review(" ")])).toEqual({});
    expect(mergeCustomMetadata(review(null), [review(null)])).toEqual({});
  });
});

it("mergeCustomMetadata reads a column of several values that has none as an empty list", () => {
  const none = [field({ key: "#g", separator: ",", value: null })];
  expect(mergeCustomMetadata(none, [none, genre("a")])).toEqual({ "#g": ["a"] });
});

// The sort key (#391): what a Book shows for the value its page is sorted by, its value by the
// display table (#429), standard Fields by their lookup name where two share a datatype.
import { describe, expect, it } from "vitest";
import { CALIBRE_DATATYPES } from "../../../src/domain/book/field-display.js";
import { sortKeyOf, type SortField } from "../../../src/domain/book/sort-key.js";

const custom = (datatype: string): SortField => ({ key: "#column", datatype });
const standard = (key: string, datatype: string): SortField => ({ key, datatype });

describe("sortKeyOf by lookup name", () => {
  it("shows pubdate as the day the human set, by #393's day rule", () => {
    expect(sortKeyOf(standard("pubdate", "datetime"), { value: "1998-05-31T21:00:00+00:00" })).toEqual({
      key: "1998-06-01",
    });
  });

  it("says no date for a Book without a pubdate", () => {
    expect(sortKeyOf(standard("pubdate", "datetime"), { value: null })).toEqual({ key: "no date" });
  });

  it("shows timestamp as the full UTC instant, after the word added", () => {
    expect(sortKeyOf(standard("timestamp", "datetime"), { value: "2026-11-26T08:19:49+00:00" })).toEqual({
      key: "2026-11-26T08:19:49+00:00",
      label: "added",
    });
  });

  it("shows last_modified as the full UTC instant, after the word modified", () => {
    expect(sortKeyOf(standard("last_modified", "datetime"), { value: "2026-12-01T10:00:00+00:00" })).toEqual({
      key: "2026-12-01T10:00:00+00:00",
      label: "modified",
    });
  });

  it("says no date, without a label, for an instant that is missing", () => {
    expect(sortKeyOf(standard("timestamp", "datetime"), { value: null })).toEqual({ key: "no date" });
    expect(sortKeyOf(standard("last_modified", "datetime"), { value: "" })).toEqual({ key: "no date" });
  });

  it("shows nothing extra for authors and title: the Book line already shows them", () => {
    expect(sortKeyOf(standard("title", "text"), { value: "Good Omens" })).toBeNull();
    expect(sortKeyOf(standard("authors", "text"), { value: ["Terry Pratchett", "Neil Gaiman"] })).toBeNull();
  });
});

describe("sortKeyOf by datatype", () => {
  it("shows a rating in stars, and not rated for none", () => {
    expect(sortKeyOf(standard("rating", "rating"), { value: 4.5 })).toEqual({ key: "4.5 of 5 stars" });
    expect(sortKeyOf(custom("rating"), { value: 1 })).toEqual({ key: "1 of 5 stars" });
    expect(sortKeyOf(standard("rating", "rating"), { value: 0 })).toEqual({ key: "not rated" });
    expect(sortKeyOf(custom("rating"), { value: null })).toEqual({ key: "not rated" });
  });

  it("shows a series with its number, and no series for none", () => {
    expect(sortKeyOf(standard("series", "series"), { value: "Foundation", index: 2 })).toEqual({
      key: "Foundation [2]",
    });
    expect(sortKeyOf(custom("series"), { value: "Discworld", index: 1.5 })).toEqual({ key: "Discworld [1.5]" });
    expect(sortKeyOf(custom("series"), { value: "Discworld" })).toEqual({ key: "Discworld" });
    expect(sortKeyOf(custom("series"), { value: null })).toEqual({ key: "no series" });
  });

  it("shows a custom date column holding a date by the day rule", () => {
    expect(sortKeyOf(custom("datetime"), { value: "2019-12-31T21:00:00+00:00" })).toEqual({ key: "2020-01-01" });
    expect(sortKeyOf(custom("datetime"), { value: null })).toEqual({ key: "no date" });
  });

  it("shows numbers as they are", () => {
    expect(sortKeyOf(custom("int"), { value: 42 })).toEqual({ key: "42" });
    expect(sortKeyOf(custom("int"), { value: 0 })).toEqual({ key: "0" });
    expect(sortKeyOf(custom("float"), { value: 3.25 })).toEqual({ key: "3.25" });
    expect(sortKeyOf(custom("float"), { value: null })).toEqual({ key: "no value" });
  });

  it("shows text, enumeration and composite columns as their value", () => {
    expect(sortKeyOf(standard("publisher", "text"), { value: "Gollancz" })).toEqual({ key: "Gollancz" });
    expect(sortKeyOf(custom("text"), { value: ["to read", "fiction"] })).toEqual({ key: "to read, fiction" });
    expect(sortKeyOf(custom("enumeration"), { value: "Reading" })).toEqual({ key: "Reading" });
    expect(sortKeyOf(custom("composite"), { value: "B-12" })).toEqual({ key: "B-12" });
  });

  it("shows no key for a long-text column: its value is untrusted HTML", () => {
    expect(sortKeyOf(custom("comments"), { value: "Read <b>twice</b>" })).toBeNull();
    expect(sortKeyOf(custom("comments"), { value: null })).toBeNull();
  });

  it("says no value for a text column that is empty", () => {
    expect(sortKeyOf(custom("text"), { value: null })).toEqual({ key: "no value" });
    expect(sortKeyOf(custom("text"), { value: [] })).toEqual({ key: "no value" });
    expect(sortKeyOf(custom("enumeration"), { value: "" })).toEqual({ key: "no value" });
  });

  it("shows a bool as yes or no, and no value when unset", () => {
    expect(sortKeyOf(custom("bool"), { value: true })).toEqual({ key: "yes" });
    expect(sortKeyOf(custom("bool"), { value: false })).toEqual({ key: "no" });
    expect(sortKeyOf(custom("bool"), { value: null })).toEqual({ key: "no value" });
  });

  it("shows the raw value of a datatype it does not know", () => {
    expect(sortKeyOf(custom("geo"), { value: "50.45,30.52" })).toEqual({ key: "50.45,30.52" });
    expect(sortKeyOf(custom("geo"), { value: 7 })).toEqual({ key: "7" });
    expect(sortKeyOf(custom("geo"), { value: null })).toEqual({ key: "no value" });
  });

  it("knows every datatype Calibre gives a column", () => {
    expect(CALIBRE_DATATYPES).toEqual([
      "text",
      "comments",
      "series",
      "enumeration",
      "int",
      "float",
      "rating",
      "bool",
      "datetime",
      "composite",
    ]);
  });
});

describe("sortKeyOf keeps a key to one short line", () => {
  it("turns control characters into spaces and cuts a long value", () => {
    expect(sortKeyOf(custom("text"), { value: "Shelf\nA" })).toEqual({ key: "Shelf A" });
    const key = sortKeyOf(custom("text"), { value: "x".repeat(500) })?.key ?? "";
    expect(key).toHaveLength(100);
    expect(key.endsWith("…")).toBe(true);
  });
});

describe("sortKeyOf gives a label only to a key that needs one", () => {
  it("leaves the label out of a key that says what it is", () => {
    expect(sortKeyOf(custom("int"), { value: 42 })).toStrictEqual({ key: "42" });
  });
});

describe("sortKeyOf reads a Field by its lookup name before its datatype", () => {
  it("treats a datatype that is a lookup name as unknown", () => {
    expect(sortKeyOf(custom("title"), { value: "Shelf A" })).toEqual({ key: "Shelf A" });
  });
});

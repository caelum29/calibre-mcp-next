// How /ajax/book's custom column of datatype comments says what its text is (#472): Calibre's
// `display.interpret_as`, which decides whether the text is HTML to convert or shown as it is.
import { describe, expect, it } from "vitest";
import { parseBookJson } from "../../../src/adapters/content-server/book-json.js";
import { asTextIfUnknown } from "../../../src/adapters/content-server/datatype.js";

/** One Book with one custom column `#review` of `datatype`, its `display` as given. */
function bookWith(datatype: string, display: unknown) {
  const column = { name: "Review", datatype, "#value#": "Dense but clear", display };
  const json = {
    title: "Discrete Mathematics",
    uuid: "0d6f0a3e-8a0e-4c1b-9a37-1f2e3d4c5b6a",
    authors: ["Oscar Levin"],
    formats: ["pdf"],
    last_modified: "2026-03-01T10:00:00+00:00",
    timestamp: "2026-03-01T10:00:00+00:00",
    user_metadata: { "#review": column },
  };
  return parseBookJson(json, 12, asTextIfUnknown);
}

describe("parseBookJson, a long-text column's interpret_as", () => {
  it.each(["html", "markdown", "long-text", "short-text"])("reads %s", (form) => {
    expect(bookWith("comments", { interpret_as: form })?.customFields[0]).toMatchObject({ interpretAs: form });
  });

  it.each([
    ["no display", undefined],
    ["a display without interpret_as", { heading_position: "hide" }],
    ["a form Calibre may add later", { interpret_as: "rich-text" }],
  ])("reads %s as HTML, Calibre's default", (_name, display) => {
    expect(bookWith("comments", display)?.customFields[0]).toMatchObject({ interpretAs: "html" });
  });

  it("gives a column of another datatype no interpret_as", () => {
    expect(bookWith("text", { interpret_as: "markdown" })?.customFields[0]).not.toHaveProperty("interpretAs");
  });
});

// Added after the #581 mutation run: each check of /ajax/book's shape on its own.
const parse = (json: unknown) => parseBookJson(json, 7, asTextIfUnknown);

describe("parseBookJson, the shape of a Book", () => {
  const minimal = {
    title: "A",
    uuid: "u",
    authors: ["B"],
    formats: ["epub"],
    last_modified: "2026-01-01T00:00:00+00:00",
    timestamp: "2025-12-31T00:00:00+00:00",
  };

  it("refuses a null body as no Book, without a throw", () => {
    expect(parse(null)).toBeUndefined();
  });

  it.each([
    ["a uuid", { uuid: 5 }],
    ["a last_modified", { last_modified: 5 }],
    ["comments", { comments: 5 }],
    ["a publisher", { publisher: 5 }],
    ["a pubdate", { pubdate: 5 }],
    ["identifiers", { identifiers: "isbn" }],
    ["a custom column", { user_metadata: { "#x": null } }],
  ])("refuses %s of the wrong type", (_name, field) => {
    expect(parse({ ...minimal, ...field })).toBeUndefined();
  });

  it("reads null identifiers and null custom columns as none", () => {
    expect(parse({ ...minimal, identifiers: null, user_metadata: null })).toMatchObject({
      identifiers: {},
      customFields: [],
    });
  });

  it("gives the series its index, and index 1 when Calibre has no number for it", () => {
    expect(parse({ ...minimal, series: "S", series_index: 3 })?.series).toEqual({ name: "S", index: 3 });
    expect(parse({ ...minimal, series: "S", series_index: null })?.series).toEqual({ name: "S", index: 1 });
  });

  it("leaves no key for a Field Calibre has no value for", () => {
    const book = parse(minimal);
    expect(book && ["series", "comments", "publisher", "published"].filter((key) => key in book)).toEqual([]);
  });

  it("reads a custom column without #value# as no value", () => {
    const column = { name: "Shelf", datatype: "text" };
    expect(parse({ ...minimal, user_metadata: { "#shelf": column } })?.customFields).toEqual([
      { key: "#shelf", name: "Shelf", datatype: "text", value: null },
    ]);
  });

  it("reads a null display and a null is_multiple2 as none given", () => {
    const column = { name: "Review", datatype: "comments", "#value#": "x", display: null, is_multiple2: null };
    expect(parse({ ...minimal, user_metadata: { "#review": column } })?.customFields).toStrictEqual([
      { key: "#review", name: "Review", datatype: "comments", value: "x", interpretAs: "html" },
    ]);
  });
});

// #524: calibre_update_book shows the author sort it overwrites, so an empty one must read as none.
describe("parseBookJson, the author sort", () => {
  const book = {
    title: "A",
    uuid: "u",
    authors: ["B"],
    formats: ["epub"],
    last_modified: "2026-01-01T00:00:00+00:00",
    timestamp: "2025-12-31T00:00:00+00:00",
  };

  it("reads a stored one", () => {
    expect(parse({ ...book, author_sort: "Author, Ann" })?.authorSort).toBe("Author, Ann");
  });

  it.each([
    ["an empty one", ""],
    ["null", null],
    ["a number", 5],
  ])("gives none for %s", (_name, value) => {
    expect(parse({ ...book, author_sort: value })).not.toHaveProperty("authorSort");
  });
});

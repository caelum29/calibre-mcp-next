// The Cursor of calibre_search_annotations (#180): it gives back the position it was made from, and
// refuses every token this server did not issue as it is.
import { describe, expect, it } from "vitest";
import {
  continueAnnotationCursor,
  decodeAnnotationCursor,
  encodeAnnotationCursor,
  nextAnnotationCursor,
  type AnnotationPosition,
  type AnnotationRepeated,
} from "../../../src/domain/annotations/annotation-cursor.js";
import { toBase64Url } from "../../../src/domain/kernel/base64url.js";
import type { JsonObject } from "../../../src/domain/kernel/json.js";

const POSITION: AnnotationPosition = { libraryId: "My_Books", query: "irony", bookId: 8, type: "bookmark", offset: 20 };

/** A token of the current shape holding `fields` over a valid one. */
const token = (fields: JsonObject): string =>
  toBase64Url(
    JSON.stringify({ k: "calibre_search_annotations", l: "My_Books", q: null, b: null, t: null, o: 0, ...fields }),
  );

/** What a decoder gives for a token it did not issue as it is. */
const UNREADABLE = { code: "invalid_cursor", reason: "unreadable" } as const;

describe("the Annotations cursor", () => {
  it.each<AnnotationPosition>([
    POSITION,
    { libraryId: "Work", query: null, bookId: 0, type: "highlight", offset: 0 },
    { libraryId: "", query: "", bookId: null, type: null, offset: 3 },
  ])("gives back the position it was made from: %o", (position) => {
    expect(decodeAnnotationCursor(encodeAnnotationCursor(position))).toEqual(position);
  });

  it.each<[string, string]>([
    ["not base64url JSON", "%%%"],
    ["JSON that is not an object", toBase64Url("[1]")],
    ["null", toBase64Url("null")],
    ["a token issued before #389, with a version and no kind", token({ v: 1, k: "annotations" })],
    ["a kind no tool has", token({ k: "find_books" })],
    ["a Library that is not a string", token({ l: 3 })],
    ["a negative offset", token({ o: -1 })],
    ["an offset that is not an integer", token({ o: 1.5 })],
    ["a query that is a number", token({ q: 7 })],
    ["a book that is negative", token({ b: -8 })],
    ["a book that is a string", token({ b: "8" })],
    ["an unknown type", token({ t: "note" })],
  ])("refuses %s", (_title, given) => {
    expect(decodeAnnotationCursor(given)).toEqual(UNREADABLE);
  });
});

// Whether a call continues the Cursor's search, and the next page's Cursor (#390).
describe("a search_annotations call with a Cursor", () => {
  const cursor = encodeAnnotationCursor(POSITION);

  it.each<[string, AnnotationRepeated]>([
    ["nothing", {}],
    ["the same query, Book and type", { query: "irony", bookId: 8, type: "bookmark" }],
    ["a blank query", { query: "" }],
    ["a query of spaces and the same Book", { query: "  ", bookId: 8 }],
  ])("continues its search when it repeats %s", (_title, repeated) => {
    expect(continueAnnotationCursor(cursor, repeated)).toEqual({ ok: true, value: POSITION });
  });

  it.each<[string, AnnotationRepeated]>([
    ["another query", { query: "satire" }],
    ["another Book", { bookId: 9 }],
    ["another type", { type: "highlight" }],
    ["a blank query and another Book", { query: "", bookId: 9 }],
  ])("is refused as another search when it repeats %s", (_title, repeated) => {
    expect(continueAnnotationCursor(cursor, repeated)).toEqual({
      ok: false,
      error: { code: "invalid_cursor", reason: "other_search" },
    });
  });

  it("is refused as unreadable for a token this server did not issue", () => {
    expect(continueAnnotationCursor("%%%", {})).toEqual({ ok: false, error: UNREADABLE });
  });
});

describe("the next search_annotations Cursor", () => {
  it("continues a middle page after the Annotations it showed", () => {
    const next = nextAnnotationCursor(POSITION, 10, 50);
    expect(next && decodeAnnotationCursor(next)).toEqual({ ...POSITION, offset: 30 });
  });

  it.each<[string, number, number]>([
    ["the last page", 5, 25],
    ["an empty page", 0, 50],
  ])("is none after %s", (_title, shown, total) => {
    expect(nextAnnotationCursor(POSITION, shown, total)).toBeNull();
  });
});

// The Cursor of calibre_search_annotations (#180): it gives back the position it was made from, and
// refuses every token this server did not issue as it is.
import { describe, expect, it } from "vitest";
import {
  decodeAnnotationCursor,
  encodeAnnotationCursor,
  type AnnotationPosition,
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

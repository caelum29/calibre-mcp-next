// The Cursor of calibre_search_notes (#181): it gives back the position it was made from, and refuses
// every token this server did not issue as it is.
import { describe, expect, it } from "vitest";
import { toBase64Url } from "../../../src/domain/kernel/base64url.js";
import type { JsonObject } from "../../../src/domain/kernel/json.js";
import { decodeNoteCursor, encodeNoteCursor, type NotePosition } from "../../../src/domain/notes/note-cursor.js";

/** A token of the current shape holding `fields` over a valid one. */
const token = (fields: JsonObject): string =>
  toBase64Url(JSON.stringify({ k: "calibre_search_notes", l: "My_Books", q: "intro", o: 0, ...fields }));

/** What a decoder gives for a token it did not issue as it is. */
const UNREADABLE = { code: "invalid_cursor", reason: "unreadable" } as const;

describe("the Notes cursor", () => {
  it.each<NotePosition>([
    { libraryId: "My_Books", query: "intro to Rust", offset: 20 },
    { libraryId: "", query: "", offset: 0 },
  ])("gives back the position it was made from: %o", (position) => {
    expect(decodeNoteCursor(encodeNoteCursor(position))).toEqual(position);
  });

  it("reads a token made by hand in the current shape", () => {
    expect(decodeNoteCursor(token({ o: 3 }))).toEqual({ libraryId: "My_Books", query: "intro", offset: 3 });
  });

  it.each<[string, string]>([
    ["not base64url JSON", "%%%"],
    ["JSON that is not an object", toBase64Url("[1]")],
    ["a JSON string", toBase64Url('"notes"')],
    ["null", toBase64Url("null")],
    ["a token issued before #389, with a version and no kind", token({ v: 1, k: "notes" })],
    ["a kind no tool has", token({ k: "annotations" })],
    ["a Library that is not a string", token({ l: 3 })],
    ["a query that is not a string", token({ q: null })],
    ["a negative offset", token({ o: -1 })],
    ["an offset that is not an integer", token({ o: 1.5 })],
    ["an offset that is a string", token({ o: "1" })],
  ])("refuses %s", (_title, given) => {
    expect(decodeNoteCursor(given)).toEqual(UNREADABLE);
  });
});

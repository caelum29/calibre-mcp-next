// The Cursor of calibre_search_full_text (#447): it gives back the position it was made from, refuses
// every token this server did not issue as it is, and says whether a call continues its search.
import { describe, expect, it } from "vitest";
import {
  continueFullTextCursor,
  decodeFullTextCursor,
  encodeFullTextCursor,
  nextFullTextCursor,
  type FullTextPosition,
  type FullTextRepeated,
} from "../../../src/domain/full-text/full-text-cursor.js";
import { toBase64Url } from "../../../src/domain/kernel/base64url.js";
import type { JsonObject } from "../../../src/domain/kernel/json.js";
import { encodeNoteCursor } from "../../../src/domain/notes/note-cursor.js";

/** A token of the current shape holding `fields` over a valid one. */
const token = (fields: JsonObject): string =>
  toBase64Url(JSON.stringify({ k: "calibre_search_full_text", l: "My_Books", q: "darcy", t: 25, o: 10, ...fields }));

/** What a decoder gives for a token it did not issue as it is. */
const UNREADABLE = { code: "invalid_cursor", reason: "unreadable" } as const;

describe("the full-text cursor", () => {
  it.each<FullTextPosition>([
    { libraryId: "My_Books", query: '"event sourcing"', within: 'tags:"=ddd"', total: 25, offset: 10 },
    { libraryId: "My_Books", query: "darcy", total: 3, offset: 2 },
    { libraryId: "", query: "", total: 0, offset: 0 },
  ])("gives back the position it was made from: %o", (position) => {
    expect(decodeFullTextCursor(encodeFullTextCursor(position))).toEqual(position);
  });

  it("reads a token made by hand in the current shape, with and without within", () => {
    expect(decodeFullTextCursor(token({}))).toEqual({ libraryId: "My_Books", query: "darcy", total: 25, offset: 10 });
    expect(decodeFullTextCursor(token({ w: "tags:ddd" }))).toEqual({
      libraryId: "My_Books",
      query: "darcy",
      within: "tags:ddd",
      total: 25,
      offset: 10,
    });
  });

  it.each<[string, string]>([
    ["not base64url JSON", "%%%"],
    ["JSON that is not an object", toBase64Url("[1]")],
    ["null", toBase64Url("null")],
    ["a kind no tool has", token({ k: "full_text" })],
    ["a Library that is not a string", token({ l: 3 })],
    ["a query that is not a string", token({ q: null })],
    ["a within that is not a string", token({ w: 3 })],
    ["a negative total", token({ t: -1 })],
    ["a total that is not an integer", token({ t: 2.5 })],
    ["a total that is a string", token({ t: "25" })],
    ["a negative offset", token({ o: -1 })],
    ["an offset that is not an integer", token({ o: 1.5 })],
    ["an offset that is a string", token({ o: "1" })],
  ])("refuses %s", (_title, given) => {
    expect(decodeFullTextCursor(given)).toEqual(UNREADABLE);
  });

  it("names the tool whose Cursor it was given", () => {
    const notes = encodeNoteCursor({ libraryId: "My_Books", query: "darcy", offset: 3 });
    expect(decodeFullTextCursor(notes)).toEqual({
      code: "invalid_cursor",
      reason: "other_tool",
      tool: "calibre_search_notes",
    });
  });
});

// Whether a call continues the Cursor's search, and the next page's Cursor.
describe("a search_full_text call with a Cursor", () => {
  const position: FullTextPosition = {
    libraryId: "My_Books",
    query: "darcy",
    within: "tags:ddd",
    total: 25,
    offset: 20,
  };
  const cursor = encodeFullTextCursor(position);

  it.each<[string, FullTextRepeated]>([
    ["nothing", {}],
    ["the same query", { query: "darcy" }],
    ["a blank query", { query: "" }],
    ["a query of spaces", { query: " \t" }],
    ["the same within", { within: "tags:ddd" }],
    ["a blank within", { within: "  " }],
    ["both, the same", { query: "darcy", within: "tags:ddd" }],
  ])("continues the search when it repeats %s", (_title, repeated) => {
    expect(continueFullTextCursor(cursor, repeated)).toEqual({ ok: true, value: position });
  });

  it.each<[string, FullTextRepeated]>([
    ["another query", { query: "pride" }],
    ["the query in another case", { query: "Darcy" }],
    ["another within", { within: "tags:cooking" }],
    ["another query and the same within", { query: "pride", within: "tags:ddd" }],
  ])("refuses it as another search when it repeats %s", (_title, repeated) => {
    expect(continueFullTextCursor(cursor, repeated)).toEqual({
      ok: false,
      error: { code: "invalid_cursor", reason: "other_search" },
    });
  });

  it("refuses a within when the search had none", () => {
    const without = encodeFullTextCursor({ libraryId: "My_Books", query: "darcy", total: 25, offset: 20 });
    expect(continueFullTextCursor(without, { within: "tags:ddd" })).toEqual({
      ok: false,
      error: { code: "invalid_cursor", reason: "other_search" },
    });
    expect(continueFullTextCursor(without, { within: " " }).ok).toBe(true);
  });

  it("names the tool whose Cursor it was given, and refuses what it did not issue", () => {
    const notes = encodeNoteCursor({ libraryId: "My_Books", query: "darcy", offset: 3 });
    expect(continueFullTextCursor(notes, {})).toEqual({
      ok: false,
      error: { code: "invalid_cursor", reason: "other_tool", tool: "calibre_search_notes" },
    });
    expect(continueFullTextCursor("%%%", {})).toEqual({ ok: false, error: UNREADABLE });
  });
});

describe("the Cursor of the next page", () => {
  const position: FullTextPosition = { libraryId: "My_Books", query: "darcy", total: 25, offset: 10 };

  it("names the offset after the Books shown", () => {
    const next = nextFullTextCursor(position, 10, 25);
    expect(next === null ? next : decodeFullTextCursor(next)).toEqual({ ...position, offset: 20 });
  });

  it("carries the total of the page it came from, not the one the page before had", () => {
    const next = nextFullTextCursor(position, 10, 24);
    expect(next === null ? next : decodeFullTextCursor(next)).toEqual({ ...position, total: 24, offset: 20 });
  });

  it.each<[string, number, number]>([
    ["the last Book is shown", 15, 25],
    ["more than the rest is asked for", 20, 25],
    ["no Book is shown", 0, 25],
  ])("is null when %s", (_title, shown, total) => {
    expect(nextFullTextCursor(position, shown, total)).toBeNull();
  });
});

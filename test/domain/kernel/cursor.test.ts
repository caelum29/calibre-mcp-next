// The one Cursor token format (#389): base64url over JSON tagged with the issuing tool's wire name.
// A tool reads only its own tokens, and names the tool another one belongs to.
import {
  decodeCheckCursor,
  describeInvalidCheckCursor,
  encodeCheckCursor,
} from "../../../src/domain/curation/check-cursor.js";
import {
  decodeDuplicateCursor,
  describeInvalidDuplicateCursor,
  encodeDuplicateCursor,
} from "../../../src/domain/curation/duplicate-cursor.js";
import { describe, expect, it } from "vitest";
import { decodeAddCursor, describeInvalidAddCursor, encodeAddCursor } from "../../../src/domain/write/add-cursor.js";
import { decodeAnnotationCursor, encodeAnnotationCursor } from "../../../src/domain/annotations/annotation-cursor.js";
import { describeAnnotationCursor } from "../../../src/domain/annotations/annotation-text.js";
import { describeInvalidCursor } from "../../../src/domain/book/found-books.js";
import { decodeFullTextCursor, encodeFullTextCursor } from "../../../src/domain/full-text/full-text-cursor.js";
import { describeFullTextCursor } from "../../../src/domain/full-text/full-text-hits.js";
import { decodeSearchCursor, encodeSearchCursor } from "../../../src/domain/book/search-cursor.js";
import { decodeFigureCursor, encodeFigureCursor } from "../../../src/domain/figures/figure-cursor.js";
import { describeInvalidFigureCursor } from "../../../src/domain/figures/figure-list.js";
import { toBase64Url } from "../../../src/domain/kernel/base64url.js";
import {
  CURSOR_KINDS,
  decodeCursor,
  describeOtherToolCursor,
  encodeCursor,
  nextOffset,
  WRITE_CURSOR_KINDS,
  type CursorKind,
} from "../../../src/domain/kernel/cursor.js";
import { decodeCategoryCursor, encodeCategoryCursor } from "../../../src/domain/library/category-cursor.js";
import { describeCategoryCursor } from "../../../src/domain/library/category-items-text.js";
import { decodeNoteCursor, encodeNoteCursor } from "../../../src/domain/notes/note-cursor.js";
import { describeNoteCursor } from "../../../src/domain/notes/note-text.js";
import { describeInvalidPassageCursor } from "../../../src/domain/passages/book-passages.js";
import { decodePassageCursor, encodePassageCursor } from "../../../src/domain/passages/passage-cursor.js";
import { describeInvalidReadCursor } from "../../../src/domain/reading/book-window.js";
import { decodeReadCursor, encodeReadCursor } from "../../../src/domain/reading/read-cursor.js";
import { writeToolProviders } from "../../../src/tools/pipeline/registry.js";
import { toolNamesOf } from "../../catalog/tool-identity.js";

const UNREADABLE = { ok: false, error: { code: "invalid_cursor", reason: "unreadable" } };

describe("the Cursor token", () => {
  it("gives back the fields it was made from, without its kind", () => {
    const token = encodeCursor("calibre_search_notes", { l: "My_Books", q: "Мої", o: 20, n: null });
    expect(decodeCursor(token, "calibre_search_notes")).toEqual({
      ok: true,
      value: { l: "My_Books", q: "Мої", o: 20, n: null },
    });
  });

  it("is URL-safe, so a client cannot mangle it in transit", () => {
    expect(encodeCursor("calibre_find_books", { q: 'tags:"питон" ??>>' })).toMatch(/^[A-Za-z0-9_-]+$/);
  });

  it("keeps the kind it was issued for over a field of the same name", () => {
    const token = encodeCursor("calibre_find_books", { k: "calibre_search_notes" });
    expect(decodeCursor(token, "calibre_find_books")).toEqual({ ok: true, value: {} });
  });

  it.each<[string, string]>([
    ["not base64url", "%%%"],
    ["empty", ""],
    ["base64url of no UTF-8", "_w"],
    ["not JSON", toBase64Url("k=calibre_find_books")],
    ["JSON that is not an object", toBase64Url('["calibre_find_books"]')],
    ["null", toBase64Url("null")],
    ["without a kind", toBase64Url(JSON.stringify({ v: 1, l: "My_Books", q: "", o: 0 }))],
    ["a kind no tool has", toBase64Url(JSON.stringify({ k: "notes", l: "My_Books" }))],
    ["a kind that is not a string", toBase64Url(JSON.stringify({ k: 1 }))],
  ])("refuses a token %s as unreadable", (_title, token) => {
    expect(decodeCursor(token, "calibre_find_books")).toEqual(UNREADABLE);
  });

  it("refuses another tool's token by naming that tool", () => {
    const token = encodeCursor("calibre_read_book", { o: 0 });
    expect(decodeCursor(token, "calibre_find_books")).toEqual({
      ok: false,
      error: { code: "invalid_cursor", reason: "other_tool", tool: "calibre_read_book" },
    });
  });

  it("tells the model where another tool's cursor belongs and how to go on", () => {
    expect(describeOtherToolCursor("calibre_search_notes", "calibre_find_books")).toBe(
      "This cursor continues calibre_search_notes: pass it there, or call calibre_find_books without a cursor.",
    );
  });
});

describe("the write tools among those that issue a Cursor", () => {
  it("marks exactly the CursorKinds the write registry lists", () => {
    const registered = new Set(writeToolProviders.flatMap(toolNamesOf));
    expect(WRITE_CURSOR_KINDS).toEqual(CURSOR_KINDS.filter((kind) => registered.has(kind)));
  });

  it("says a write tool's Cursor belongs to a tool the Write gate lists", () => {
    expect(describeOtherToolCursor("calibre_add_books", "calibre_find_books")).toBe(
      "This cursor continues calibre_add_books, a write tool, listed only with CALIBRE_MCP_ENABLE_WRITE=1: pass it there, or call calibre_find_books without a cursor.",
    );
  });
});

/** Each tool's encoder over a valid position, and its decoder. */
interface Tool {
  token: string;
  decode: (token: string) => object;
  /** The tool's text for a Cursor of `issuer`. */
  describe: (issuer: CursorKind) => string;
}

const TOOLS: Record<CursorKind, Tool> = {
  calibre_find_books: {
    token: encodeSearchCursor({ libraryId: "My_Books", query: "tags:python", offset: 20, sort: "title" }),
    decode: decodeSearchCursor,
    describe: (tool) => describeInvalidCursor({ code: "invalid_cursor", reason: "other_tool", tool }),
  },
  calibre_search_annotations: {
    token: encodeAnnotationCursor({ libraryId: "My_Books", query: "irony", bookId: 8, type: null, offset: 20 }),
    decode: decodeAnnotationCursor,
    describe: (tool) => describeAnnotationCursor({ code: "invalid_cursor", reason: "other_tool", tool }),
  },
  calibre_search_notes: {
    token: encodeNoteCursor({ libraryId: "My_Books", query: "rust", offset: 20 }),
    decode: decodeNoteCursor,
    describe: (tool) => describeNoteCursor({ code: "invalid_cursor", reason: "other_tool", tool }),
  },
  calibre_search_full_text: {
    token: encodeFullTextCursor({ libraryId: "My_Books", query: "darcy", total: 25, offset: 10 }),
    decode: decodeFullTextCursor,
    describe: (tool) => describeFullTextCursor({ code: "invalid_cursor", reason: "other_tool", tool }),
  },
  calibre_list_category_items: {
    token: encodeCategoryCursor({ libraryId: "My_Books", category: "tags", sort: "name", offset: 50 }),
    decode: decodeCategoryCursor,
    describe: (tool) => describeCategoryCursor({ code: "invalid_cursor", reason: "other_tool", tool }),
  },
  calibre_read_book: {
    token: encodeReadCursor({ libraryId: "My_Books", bookId: 8, format: "epub", textLength: 9000, offset: 8000 }),
    decode: decodeReadCursor,
    describe: (tool) => describeInvalidReadCursor({ code: "invalid_cursor", reason: "other_tool", tool }),
  },
  calibre_search_in_book: {
    token: encodePassageCursor({
      libraryId: "My_Books",
      bookId: 8,
      format: "epub",
      mode: "literal",
      query: "pemberley",
      textLength: 9000,
      next: 3,
    }),
    decode: decodePassageCursor,
    describe: (tool) => describeInvalidPassageCursor({ code: "invalid_cursor", reason: "other_tool", tool }),
  },
  calibre_list_figures: {
    token: encodeFigureCursor({
      libraryId: "My_Books",
      bookId: 8,
      format: "pdf",
      range: { start: 100 },
      textFingerprint: "0".repeat(64),
      next: 30,
    }),
    decode: decodeFigureCursor,
    describe: (tool) => describeInvalidFigureCursor({ code: "invalid_cursor", reason: "other_tool", tool }),
  },
  calibre_check_metadata: {
    token: encodeCheckCursor({ libraryId: "My_Books", query: "", bookIds: [], checks: ["no_isbn"], offset: 50 }),
    decode: decodeCheckCursor,
    describe: (tool) => describeInvalidCheckCursor({ code: "invalid_cursor", reason: "other_tool", tool }),
  },
  calibre_find_duplicates: {
    token: encodeDuplicateCursor({ libraryId: "My_Books", query: "", bookIds: [327], after: 327 }),
    decode: decodeDuplicateCursor,
    describe: (tool) => describeInvalidDuplicateCursor({ code: "invalid_cursor", reason: "other_tool", tool }),
  },
  calibre_add_books: {
    token: encodeAddCursor({
      libraryId: "My_Books",
      folder: "/books/Scans",
      after: "dune.epub",
      totals: { added: 1, duplicate: 0, refused: 0, unconfirmed: 0, noText: 0 },
      unconfirmed: [],
      allowDuplicate: false,
    }),
    decode: decodeAddCursor,
    describe: (tool) => describeInvalidAddCursor({ code: "invalid_cursor", reason: "other_tool", tool }),
  },
};

const FOREIGN = CURSOR_KINDS.flatMap((issuer) =>
  CURSOR_KINDS.filter((reader) => reader !== issuer).map((reader) => [issuer, reader] as const),
);

describe("each tool's Cursor in each tool", () => {
  it("covers every tool that issues a Cursor", () => {
    expect(Object.keys(TOOLS).toSorted()).toEqual([...CURSOR_KINDS].toSorted());
  });

  it.each(CURSOR_KINDS)("%s reads its own Cursor", (kind) => {
    expect(TOOLS[kind].decode(TOOLS[kind].token)).not.toHaveProperty("code");
  });

  it.each(FOREIGN)("%s's Cursor given to %s is refused with a text that sends it back there", (issuer, reader) => {
    const named =
      issuer === "calibre_add_books"
        ? "calibre_add_books, a write tool, listed only with CALIBRE_MCP_ENABLE_WRITE=1"
        : issuer;
    expect(TOOLS[reader].describe(issuer)).toBe(
      `This cursor continues ${named}: pass it there, or call ${reader} without a cursor.`,
    );
  });

  it.each(FOREIGN)("a %s Cursor given to %s is refused, naming its tool", (issuer, reader) => {
    expect(TOOLS[reader].decode(TOOLS[issuer].token)).toEqual({
      code: "invalid_cursor",
      reason: "other_tool",
      tool: issuer,
    });
  });
});

// One rule for where the next page starts, whatever the list (#390).
describe("the next offset", () => {
  it.each<[string, [offset: number, shown: number, total: number], number | null]>([
    ["a middle page: the item after it", [20, 20, 212], 40],
    ["the first page", [0, 20, 212], 20],
    ["the last page, ending at the total", [200, 12, 212], null],
    ["a page past the total", [210, 5, 212], null],
    ["an empty page, which names no next page", [20, 0, 212], null],
    ["an empty list", [0, 0, 0], null],
    ["one item short of the end", [0, 211, 212], 211],
  ])("of %s", (_title, [offset, shown, total], expected) => {
    expect(nextOffset(offset, shown, total)).toBe(expected);
  });
});

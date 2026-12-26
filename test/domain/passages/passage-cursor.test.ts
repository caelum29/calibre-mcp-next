// The Passage Cursor (#148): an opaque token for the next page of one search inside a Book text,
// bound to its Library, Book, Format, query, mode and text length. Edited, hand-made, older and
// foreign tokens decode to nothing.
import * as fc from "fast-check";
import { describe, expect, it } from "vitest";
import { z } from "zod";
import {
  continuePassageCursor,
  decodePassageCursor,
  encodePassageCursor,
  nextPassageCursor,
  type PassagePosition,
  type PassageRepeated,
} from "../../../src/domain/passages/passage-cursor.js";
import { PASSAGE_MODES } from "../../../src/domain/passages/passages.js";
import { fnv1a } from "../../../src/domain/kernel/checksum.js";
import { encodeReadCursor } from "../../../src/domain/reading/read-cursor.js";

/** What a decoder gives for a token it did not issue as it is. */
const UNREADABLE = { code: "invalid_cursor", reason: "unreadable" } as const;

const position: PassagePosition = {
  libraryId: "My Books",
  bookId: 8,
  format: "epub",
  mode: "literal",
  query: "pemberley",
  textLength: 700_000,
  next: 3,
};

const b64 = (value: unknown): string => Buffer.from(JSON.stringify(value), "utf8").toString("base64url");
const payload = z.record(z.string(), z.union([z.string(), z.number()]));
const payloadOf = (token: string): z.infer<typeof payload> =>
  payload.parse(JSON.parse(Buffer.from(token, "base64url").toString("utf8")));

describe("Passage Cursor", () => {
  it("round-trips a position", () => {
    expect(decodePassageCursor(encodePassageCursor(position))).toEqual(position);
  });

  it("is URL-safe, so a client cannot mangle it in transit", () => {
    expect(encodePassageCursor({ ...position, query: "Мої ??>> книги" })).toMatch(/^[A-Za-z0-9_-]+$/);
  });

  it.each(["", "not-a-cursor", "!!!", b64(null), b64([1, 2]), b64("x")])("refuses garbage: %j", (token) => {
    expect(decodePassageCursor(token)).toEqual(UNREADABLE);
  });

  it("refuses a read Cursor by naming the tool it continues", () => {
    const read = { libraryId: "My Books", bookId: 8, format: "epub", textLength: 700_000, offset: 3 };
    expect(decodePassageCursor(encodeReadCursor(read))).toEqual({
      code: "invalid_cursor",
      reason: "other_tool",
      tool: "calibre_read_book",
    });
  });

  it.each(Object.keys(payloadOf(encodePassageCursor(position))).filter((k) => k !== "c"))(
    "refuses a token whose %s field was edited after it was issued",
    (key) => {
      const fields = payloadOf(encodePassageCursor(position));
      const value = fields[key];
      const edited = { ...fields, [key]: typeof value === "number" ? value + 1 : `${value}x` };
      expect(decodePassageCursor(b64(edited))).toEqual(UNREADABLE);
    },
  );

  it("refuses a token issued before the kind (#389), even with a matching checksum", () => {
    const { k: _kind, ...fields } = payloadOf(encodePassageCursor(position));
    expect(decodePassageCursor(b64({ ...fields, v: 1 }))).toEqual(UNREADABLE);
  });

  it("refuses a token missing any field", () => {
    const fields = payloadOf(encodePassageCursor(position));
    for (const key of Object.keys(fields)) {
      const without = Object.fromEntries(Object.entries(fields).filter(([k]) => k !== key));
      expect(decodePassageCursor(b64(without))).toEqual(UNREADABLE);
    }
  });

  it("refuses a negative index, an unknown mode and a non-string query", () => {
    expect(decodePassageCursor(encodePassageCursor({ ...position, next: -1 }))).toEqual(UNREADABLE);
    expect(decodePassageCursor(encodePassageCursor({ ...position, bookId: 1.5 }))).toEqual(UNREADABLE);
    expect(decodePassageCursor(encodePassageCursor({ ...position, textLength: -1 }))).toEqual(UNREADABLE);
    const fields = payloadOf(encodePassageCursor(position));
    expect(decodePassageCursor(b64({ ...fields, m: "fuzzy" }))).toEqual(UNREADABLE);
    expect(decodePassageCursor(b64({ ...fields, q: 7 }))).toEqual(UNREADABLE);
    expect(decodePassageCursor(b64({ ...fields, l: 7 }))).toEqual(UNREADABLE);
    expect(decodePassageCursor(b64({ ...fields, f: 7 }))).toEqual(UNREADABLE);
  });

  it("decodes to the position it was made from, for any search", async () => {
    await fc.assert(
      fc.property(
        fc.record({
          libraryId: fc.string({ unit: "grapheme" }),
          bookId: fc.nat(),
          format: fc.string({ unit: "grapheme", minLength: 1 }),
          mode: fc.constantFrom(...PASSAGE_MODES),
          query: fc.string({ unit: "grapheme" }),
          span: fc.nat({ max: 50_000_000 }).chain((n) => fc.tuple(fc.constant(n), fc.nat({ max: n }))),
        }),
        ({ span: [textLength, next], ...rest }) => {
          const p = { ...rest, textLength, next };
          expect(decodePassageCursor(encodePassageCursor(p))).toEqual(p);
        },
      ),
    );
  });

  it("refuses rather than throws on any other string", async () => {
    await fc.assert(
      fc.property(fc.string(), (token) => {
        expect(() => decodePassageCursor(token)).not.toThrow();
      }),
    );
  });

  // Forged with the right checksum: only the field checks stand between such a token and a page.
  const forged = (fields: Record<string, string | number>): string => {
    const { l, b, f, m, q, n, i } = fields;
    return b64({ k: "calibre_search_in_book", ...fields, c: fnv1a(JSON.stringify([l, b, f, m, q, n, i])) });
  };
  const good = { l: "My Books", b: 8, f: "epub", m: "literal", q: "pemberley", n: 700_000, i: 3 };

  it("accepts a token forged with the right checksum and good fields, so the checks below are what refuse", () => {
    expect(decodePassageCursor(forged(good))).toEqual(position);
  });

  it.each<[string, Record<string, string | number>]>([
    ["a number as Library", { l: 7 }],
    ["a number as Format", { f: 7 }],
    ["an empty Format", { f: "" }],
    ["a number as query", { q: 7 }],
    ["an unknown mode", { m: "fuzzy" }],
    ["a fractional Book id", { b: 1.5 }],
    ["a negative text length", { n: -1 }],
    ["a negative index", { i: -1 }],
    ["an index past the text length", { i: 700_001 }],
  ])("refuses a token forged with the right checksum and %s", (_, bad) => {
    expect(decodePassageCursor(forged({ ...good, ...bad }))).toEqual(UNREADABLE);
  });
});

// Whether a call continues the Cursor's search, and the next page's Cursor (#390).
describe("a search_in_book call with a Cursor", () => {
  const cursor = encodePassageCursor(position);

  it.each<[string, PassageRepeated]>([
    ["the same Book and nothing else", { bookId: 8 }],
    ["the same Format, query and mode", { bookId: 8, format: "epub", query: "pemberley", mode: "literal" }],
    ["the same Format in upper case", { bookId: 8, format: "EPUB" }],
    ["a blank query", { bookId: 8, query: "", mode: "literal" }],
    ["a query of spaces and a blank Format", { bookId: 8, query: "  ", format: " " }],
  ])("continues its search when it repeats %s", (_title, repeated) => {
    expect(continuePassageCursor(cursor, repeated)).toEqual({ ok: true, value: position });
  });

  it.each<[string, PassageRepeated]>([
    ["another Book", { bookId: 9 }],
    ["another Format", { bookId: 8, format: "pdf" }],
    ["another query", { bookId: 8, query: "netherfield" }],
    ["the query in another case", { bookId: 8, query: "Pemberley" }],
    ["another mode", { bookId: 8, mode: "keyword" }],
    ["a blank query and another mode", { bookId: 8, query: "", mode: "regex" }],
  ])("is refused as another search when it repeats %s", (_title, repeated) => {
    expect(continuePassageCursor(cursor, repeated)).toEqual({
      ok: false,
      error: { code: "invalid_cursor", reason: "other_search" },
    });
  });

  it("is refused as unreadable for a token this server did not issue", () => {
    expect(continuePassageCursor("garbage", { bookId: 8 })).toEqual({ ok: false, error: UNREADABLE });
  });

  it("continues a middle page after the Passages it showed", () => {
    const next = nextPassageCursor(position, 5, 40);
    expect(next && decodePassageCursor(next)).toEqual({ ...position, next: 8 });
  });

  it.each<[string, number, number]>([
    ["the last page", 2, 5],
    ["an empty page", 0, 40],
  ])("gives no next Cursor after %s", (_title, shown, total) => {
    expect(nextPassageCursor(position, shown, total)).toBeNull();
  });
});

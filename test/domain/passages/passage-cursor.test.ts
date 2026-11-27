// The Passage Cursor (#148): an opaque token for the next page of one search inside a Book text,
// bound to its Library, Book, Format, query, mode and text length. Edited, hand-made, older and
// foreign tokens decode to nothing.
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { z } from "zod";
import {
  decodePassageCursor,
  encodePassageCursor,
  type PassagePosition,
} from "../../../src/domain/passages/passage-cursor.js";
import { PASSAGE_MODES } from "../../../src/domain/passages/passages.js";
import { encodeReadCursor } from "../../../src/domain/reading/read-cursor.js";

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
    expect(decodePassageCursor(token)).toBeUndefined();
  });

  it("refuses a read Cursor: it names no search", () => {
    const read = { libraryId: "My Books", bookId: 8, format: "epub", textLength: 700_000, offset: 3 };
    expect(decodePassageCursor(encodeReadCursor(read))).toBeUndefined();
  });

  it.each(Object.keys(payloadOf(encodePassageCursor(position))).filter((k) => k !== "c"))(
    "refuses a token whose %s field was edited after it was issued",
    (key) => {
      const fields = payloadOf(encodePassageCursor(position));
      const value = fields[key];
      const edited = { ...fields, [key]: typeof value === "number" ? value + 1 : `${value}x` };
      expect(decodePassageCursor(b64(edited))).toBeUndefined();
    },
  );

  it("refuses an older or newer version, even with a matching checksum", () => {
    const fields = payloadOf(encodePassageCursor(position));
    expect(decodePassageCursor(b64({ ...fields, v: 0 }))).toBeUndefined();
    expect(decodePassageCursor(b64({ ...fields, v: 2 }))).toBeUndefined();
  });

  it("refuses a token missing any field", () => {
    const fields = payloadOf(encodePassageCursor(position));
    for (const key of Object.keys(fields)) {
      const without = Object.fromEntries(Object.entries(fields).filter(([k]) => k !== key));
      expect(decodePassageCursor(b64(without))).toBeUndefined();
    }
  });

  it("refuses a negative index, an unknown mode and a non-string query", () => {
    expect(decodePassageCursor(encodePassageCursor({ ...position, next: -1 }))).toBeUndefined();
    expect(decodePassageCursor(encodePassageCursor({ ...position, bookId: 1.5 }))).toBeUndefined();
    expect(decodePassageCursor(encodePassageCursor({ ...position, textLength: -1 }))).toBeUndefined();
    const fields = payloadOf(encodePassageCursor(position));
    expect(decodePassageCursor(b64({ ...fields, m: "fuzzy" }))).toBeUndefined();
    expect(decodePassageCursor(b64({ ...fields, q: 7 }))).toBeUndefined();
    expect(decodePassageCursor(b64({ ...fields, l: 7 }))).toBeUndefined();
    expect(decodePassageCursor(b64({ ...fields, f: 7 }))).toBeUndefined();
  });

  it("decodes to the position it was made from, for any search", () => {
    fc.assert(
      fc.property(
        fc.record({
          libraryId: fc.string({ unit: "grapheme" }),
          bookId: fc.nat(),
          format: fc.string({ unit: "grapheme" }),
          mode: fc.constantFrom(...PASSAGE_MODES),
          query: fc.string({ unit: "grapheme" }),
          textLength: fc.nat(),
          next: fc.nat(),
        }),
        (p) => {
          expect(decodePassageCursor(encodePassageCursor(p))).toEqual(p);
        },
      ),
    );
  });

  it("refuses rather than throws on any other string", () => {
    fc.assert(
      fc.property(fc.string(), (token) => {
        expect(() => decodePassageCursor(token)).not.toThrow();
      }),
    );
  });
});

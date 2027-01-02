// The Read cursor (#21): an opaque token for the next window of one Book text, bound to its
// Library, Book, Format and text length. Restates the Old server's content-cursor tests
// (round trip, garbage, negative offset, missing id, older versions refused) for the new shape.
import * as fc from "fast-check";
import { describe, expect, it } from "vitest";
import { z } from "zod";
import {
  continueReadCursor,
  decodeReadCursor,
  encodeReadCursor,
  nextReadCursor,
  type ReadPosition,
  type ReadRepeated,
} from "../../../src/domain/reading/read-cursor.js";
import { encodeSearchCursor } from "../../../src/domain/book/search-cursor.js";

/** What a decoder gives for a token it did not issue as it is. */
const UNREADABLE = { code: "invalid_cursor", reason: "unreadable" } as const;

const position: ReadPosition = { libraryId: "My Books", bookId: 658, format: "pdf", textLength: 10_000, offset: 8000 };

const b64 = (value: unknown): string => Buffer.from(JSON.stringify(value), "utf8").toString("base64url");
const payload = z.record(z.string(), z.union([z.string(), z.number()]));
const payloadOf = (token: string): z.infer<typeof payload> =>
  payload.parse(JSON.parse(Buffer.from(token, "base64url").toString("utf8")));

describe("Read cursor", () => {
  it("round-trips a position", () => {
    expect(decodeReadCursor(encodeReadCursor(position))).toEqual(position);
  });

  it("refuses the token it issued before the kind (#389): the model reads again from the start", () => {
    const issued =
      "eyJ2IjoxLCJsIjoi0JzQvtGXINC60L3QuNCz0LgiLCJiIjo2NTgsImYiOiJwZGYiLCJuIjoxMDAwMCwibyI6ODAwMCwiYyI6ImM3MjhlYjRhIn0";
    expect(decodeReadCursor(issued)).toEqual(UNREADABLE);
  });

  it("is URL-safe, so a client cannot mangle it in transit", () => {
    expect(encodeReadCursor({ ...position, libraryId: "Мої книги ??>>" })).toMatch(/^[A-Za-z0-9_-]+$/);
  });

  it.each(["", "not-a-cursor", "!!!", b64(null), b64([1, 2]), b64("x")])("refuses garbage: %j", (token) => {
    expect(decodeReadCursor(token)).toEqual(UNREADABLE);
  });

  it("refuses a search Cursor by naming the tool it continues", () => {
    expect(
      decodeReadCursor(encodeSearchCursor({ libraryId: "My Books", query: "", offset: 20, sort: "title" })),
    ).toEqual({ code: "invalid_cursor", reason: "other_tool", tool: "calibre_find_books" });
  });

  it("refuses the Old server's content cursor, whose offsets count into other text", () => {
    expect(decodeReadCursor(b64({ v: 3, offset: 8000, id: 658, format: "pdf" }))).toEqual(UNREADABLE);
    expect(decodeReadCursor(b64({ offset: 8000, id: 658, format: "pdf" }))).toEqual(UNREADABLE);
  });

  it("refuses a token whose fields were edited after it was issued", () => {
    const payload = payloadOf(encodeReadCursor(position));
    const edited = Object.fromEntries(
      Object.entries(payload).map(([k, v]) => [k, typeof v === "number" && v === 8000 ? 8001 : v]),
    );
    expect(edited).not.toEqual(payload);
    expect(decodeReadCursor(b64(edited))).toEqual(UNREADABLE);
  });

  it("refuses a negative offset, an offset past the text, and a missing book id", () => {
    const fields = payloadOf(encodeReadCursor(position));
    const without = (key: string) => b64(Object.fromEntries(Object.entries(fields).filter(([k]) => k !== key)));
    expect(decodeReadCursor(encodeReadCursor({ ...position, offset: -1 }))).toEqual(UNREADABLE);
    expect(decodeReadCursor(encodeReadCursor({ ...position, offset: 10_001 }))).toEqual(UNREADABLE);
    for (const key of Object.keys(fields)) expect(decodeReadCursor(without(key))).toEqual(UNREADABLE);
  });

  it("decodes to the position it was made from, for any Library, Book, Format and offset", async () => {
    await fc.assert(
      fc.property(
        fc.record({
          libraryId: fc.string({ unit: "grapheme" }),
          bookId: fc.nat(),
          format: fc.string({ unit: "grapheme", minLength: 1 }),
          span: fc.nat({ max: 50_000_000 }).chain((n) => fc.tuple(fc.constant(n), fc.nat({ max: n }))),
        }),
        ({ libraryId, bookId, format, span: [textLength, offset] }) => {
          const p = { libraryId, bookId, format, textLength, offset };
          expect(decodeReadCursor(encodeReadCursor(p))).toEqual(p);
        },
      ),
    );
  });

  it("refuses rather than throws on any other string", async () => {
    await fc.assert(
      fc.property(fc.string(), (token) => {
        expect(() => decodeReadCursor(token)).not.toThrow();
      }),
    );
  });
});

// Whether a call continues the Cursor's text, and the next window's Cursor (#390).
describe("a read_book call with a Cursor", () => {
  const cursor = encodeReadCursor(position);

  it.each<[string, ReadRepeated]>([
    ["the same Book and no Format", { bookId: 658 }],
    ["the same Format", { bookId: 658, format: "pdf" }],
    ["the same Format in upper case", { bookId: 658, format: "PDF" }],
    ["a blank Format", { bookId: 658, format: "" }],
    ["a Format of spaces", { bookId: 658, format: "  " }],
  ])("continues its text when it repeats %s", (_title, repeated) => {
    expect(continueReadCursor(cursor, repeated)).toEqual({ ok: true, value: position });
  });

  it.each<[string, ReadRepeated]>([
    ["another Book", { bookId: 659 }],
    ["another Format", { bookId: 658, format: "epub" }],
    ["another Book and a blank Format", { bookId: 659, format: "" }],
  ])("is refused as another Book when it repeats %s", (_title, repeated) => {
    expect(continueReadCursor(cursor, repeated)).toEqual({
      ok: false,
      error: { code: "invalid_cursor", reason: "other_book" },
    });
  });

  it("is refused as unreadable for a token this server did not issue", () => {
    expect(continueReadCursor("garbage", { bookId: 658 })).toEqual({ ok: false, error: UNREADABLE });
  });

  it("continues a middle window after the characters it showed", () => {
    const next = nextReadCursor({ ...position, offset: 0 }, 7990, 10_000);
    expect(next && decodeReadCursor(next)).toEqual({ ...position, offset: 7990 });
  });

  it.each<[string, number, number]>([
    ["the window that ends the text", 8000, 2000],
    ["an empty window", 8000, 0],
  ])("gives no next Cursor after %s", (_title, offset, shown) => {
    expect(nextReadCursor({ ...position, offset }, shown, 10_000)).toBeNull();
  });
});

// A Cursor of a read up to an offset (#974).
describe("Read cursor with until", () => {
  const bounded: ReadPosition = { ...position, until: 9000 };

  it("round-trips a position with until", () => {
    expect(decodeReadCursor(encodeReadCursor(bounded))).toEqual(bounded);
  });

  it("refuses a token whose until was edited or removed after it was issued", () => {
    const fields = payloadOf(encodeReadCursor(bounded));
    const edited = Object.fromEntries(Object.entries(fields).map(([k, v]) => [k, v === 9000 ? 9001 : v]));
    const removed = Object.fromEntries(Object.entries(fields).filter(([, v]) => v !== 9000));
    expect(edited).not.toEqual(fields);
    expect(decodeReadCursor(b64(edited))).toEqual(UNREADABLE);
    expect(decodeReadCursor(b64(removed))).toEqual(UNREADABLE);
  });

  it.each([7999, 10_001])("refuses until %i, before the offset or past the text", (until) => {
    expect(decodeReadCursor(encodeReadCursor({ ...position, until }))).toEqual(UNREADABLE);
  });

  it("gives a next Cursor that keeps until, and none once until is reached", () => {
    const next = nextReadCursor(bounded, 500, 10_000);
    expect(next && decodeReadCursor(next)).toEqual({ ...bounded, offset: 8500 });
    expect(nextReadCursor(bounded, 1000, 10_000)).toBeNull();
  });
});

describe("Read cursor with an until at the end of the text", () => {
  it("round-trips, as a read with an until past the end gives it", () => {
    const toTheEnd: ReadPosition = { ...position, until: position.textLength };
    expect(decodeReadCursor(encodeReadCursor(toTheEnd))).toEqual(toTheEnd);
  });
});

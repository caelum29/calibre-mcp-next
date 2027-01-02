// The Cursor of calibre_list_figures (#966): edited and hand-made tokens, also with a right checksum over fields of
// the wrong kind, are unreadable.
import { describe, expect, it } from "vitest";
import { z } from "zod";
import { decodeFigureCursor, encodeFigureCursor } from "../../../src/domain/figures/figure-cursor.js";
import { fnv1a } from "../../../src/domain/kernel/checksum.js";

const UNREADABLE = { code: "invalid_cursor", reason: "unreadable" };
const position = {
  libraryId: "My Books",
  bookId: 13,
  format: "pdf",
  range: { start: 100, end: 900 },
  textFingerprint: "ab".repeat(32),
  next: 30,
};

const payload = z.record(z.string(), z.union([z.string(), z.number(), z.null()]));
const payloadOf = (token: string) => payload.parse(JSON.parse(Buffer.from(token, "base64url").toString("utf8")));
const fields = payloadOf(encodeFigureCursor(position));
const token = (value: object): string => Buffer.from(JSON.stringify(value), "utf8").toString("base64url");

/** A token with these fields changed and the checksum of the changed ones. */
function forged(change: object): string {
  const all: Record<string, string | number | null | undefined> = { ...fields, ...change };
  const checked = [all["l"], all["b"], all["f"], all["s"], all["e"], all["t"], all["i"]];
  return token({ ...all, c: fnv1a(JSON.stringify(checked)) });
}

describe("Figure Cursor", () => {
  it.each([
    position,
    { ...position, range: {} },
    { ...position, range: { start: 0 } },
    { ...position, range: { end: 9 } },
  ])("round-trips a position: %j", (given) => {
    expect(decodeFigureCursor(encodeFigureCursor(given))).toEqual(given);
    // the forger below gives the checksum the encoder gives, so what it is refused for is the field
    expect(decodeFigureCursor(forged({}))).toEqual(position);
  });

  it.each(Object.keys(fields).filter((key) => key !== "k" && key !== "c"))(
    "refuses a token whose %s was edited after it was issued",
    (key) => {
      const value = fields[key];
      const edited = typeof value === "number" ? value + 1 : `${value}x`;
      expect(decodeFigureCursor(token({ ...fields, [key]: edited }))).toEqual(UNREADABLE);
    },
  );

  it.each([{ l: 1 }, { b: "13" }, { f: 1 }, { s: "1" }, { s: -1 }, { e: "9" }, { t: 1 }, { i: -1 }])(
    "refuses a hand-made token with %j, though its checksum is right",
    (change) => {
      expect(decodeFigureCursor(forged(change))).toEqual(UNREADABLE);
    },
  );
});

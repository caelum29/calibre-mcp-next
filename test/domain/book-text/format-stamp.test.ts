// The one rule for "this Book's text did not change" (#915): which Format a Book's text is read from and what it is
// made from, from the Book's record alone.
import { describe, expect, it } from "vitest";
import { chooseFormat, madeFromKey, type FormatRecord } from "../../../src/domain/book-text/format-stamp.js";
import { fromLastModified } from "../../fakes/text-identity.js";

const MTIME = "2026-11-26T07:39:59.314797+00:00";
const MODIFIED = "2026-12-06T21:44:58+00:00";

const record = (over: Partial<FormatRecord> = {}): FormatRecord => ({
  formats: ["PDF", "EPUB"],
  formatSizes: [
    { format: "PDF", size: 20, mtime: "2026-11-26T07:50:03.475653+00:00" },
    { format: "EPUB", size: 10, mtime: MTIME },
  ],
  lastModified: MODIFIED,
  ...over,
});

describe("chooseFormat", () => {
  it("gives the first Format in preference order with its own stamp", () => {
    expect(chooseFormat(record())).toEqual({
      format: "epub",
      madeFrom: { kind: "format_stamp", size: 10, mtime: MTIME },
    });
  });

  it("gives the Format asked for, in any case, with its own stamp", () => {
    expect(chooseFormat(record(), "Pdf")).toEqual({
      format: "pdf",
      madeFrom: { kind: "format_stamp", size: 20, mtime: "2026-11-26T07:50:03.475653+00:00" },
    });
  });

  it("gives the same for a Book whose last_modified alone changed", () => {
    expect(chooseFormat(record({ lastModified: "2027-01-01T00:00:00+00:00" }))).toEqual(chooseFormat(record()));
  });

  it.each([
    ["no size", { formatSizes: [{ format: "PDF", size: 20, mtime: MTIME }] }],
    ["no mtime", { formatSizes: [{ format: "EPUB", size: 10 }] }],
  ])("falls back to last_modified for a Format with %s", (_label, over) => {
    expect(chooseFormat(record(over))).toEqual({ format: "epub", madeFrom: fromLastModified(MODIFIED) });
  });

  it("falls back to last_modified for a record without file sizes", () => {
    expect(chooseFormat({ formats: ["EPUB"], lastModified: MODIFIED })?.madeFrom).toEqual(fromLastModified(MODIFIED));
  });

  it("takes an empty file's size as a size", () => {
    const empty = record({ formatSizes: [{ format: "EPUB", size: 0, mtime: MTIME }] });
    expect(chooseFormat(empty)?.madeFrom).toEqual({ kind: "format_stamp", size: 0, mtime: MTIME });
  });

  it("gives nothing for a Book with no Format that has a text, or with no Formats listed", () => {
    expect([chooseFormat(record({ formats: ["CBZ"] })), chooseFormat({ lastModified: MODIFIED })]).toEqual([
      undefined,
      undefined,
    ]);
  });
});

describe("madeFromKey", () => {
  const stamp = { kind: "format_stamp", size: 10, mtime: MTIME } as const;

  it("is the same for the same stamp, whatever the order of its fields", () => {
    expect(madeFromKey({ mtime: MTIME, size: 10, kind: "format_stamp" })).toBe(madeFromKey(stamp));
  });

  it.each([
    ["another size", { ...stamp, size: 11 }],
    ["another mtime", { ...stamp, mtime: MODIFIED }],
    ["a last_modified equal to the mtime", fromLastModified(MTIME)],
  ])("differs for %s", (_label, other) => {
    expect(madeFromKey(other)).not.toBe(madeFromKey(stamp));
  });

  it("differs for another last_modified", () => {
    expect(madeFromKey(fromLastModified(MODIFIED))).not.toBe(madeFromKey(fromLastModified(MTIME)));
  });
});

// The Format sizes of a Book summary (#491) and their `mtime` (#915), read from `format_metadata`: a Format without a
// size is skipped, one without an `mtime` keeps its size.
import { describe, expect, it } from "vitest";
import { summaryExtras } from "../../../src/adapters/content-server/book-json.js";

describe("summaryExtras: Format sizes", () => {
  it("skips a Format Calibre gives no size for", () => {
    const entry = { format_metadata: { epub: { size: 5 }, pdf: {}, mobi: null } };
    expect(summaryExtras(entry)?.formatSizes).toEqual([{ format: "EPUB", size: 5 }]);
  });

  it("gives a file's mtime as Calibre sent it, and leaves out one that is no string", () => {
    const mtime = "2026-11-26T07:39:59.314797+00:00";
    const entry = { format_metadata: { epub: { size: 5, mtime }, pdf: { size: 6, mtime: 1 }, mobi: { mtime } } };
    expect(summaryExtras(entry)?.formatSizes).toEqual([
      { format: "EPUB", size: 5, mtime },
      { format: "PDF", size: 6 },
    ]);
  });

  it("gives no sizes for a summary without format_metadata", () => {
    expect(summaryExtras({})).not.toHaveProperty("formatSizes");
  });
});

// The Format sizes of a Book summary (#491), read from `format_metadata`: a Format without a size is skipped.
import { describe, expect, it } from "vitest";
import { summaryExtras } from "../../../src/adapters/content-server/book-json.js";

describe("summaryExtras: Format sizes", () => {
  it("skips a Format Calibre gives no size for", () => {
    const entry = { format_metadata: { epub: { size: 5 }, pdf: {}, mobi: null } };
    expect(summaryExtras(entry)?.formatSizes).toEqual([{ format: "EPUB", size: 5 }]);
  });

  it("gives no sizes for a summary without format_metadata", () => {
    expect(summaryExtras({})).not.toHaveProperty("formatSizes");
  });
});

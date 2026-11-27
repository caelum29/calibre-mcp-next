// Page starts from `\f` breaks, ported unchanged from calibre-mcp (ADR-0017).
import { describe, it, expect } from "vitest";
import { scanPageStarts } from "../../../src/domain/book-text/page-offsets.js";

describe("scanPageStarts", () => {
  it(String.raw`maps each page to the offset after its \f`, () => {
    expect(scanPageStarts("ab\fcd\fe")).toEqual([0, 3, 6]);
  });
  it("is a single page when there are no breaks", () => {
    expect(scanPageStarts("a\nb\nc")).toEqual([0]);
  });
});

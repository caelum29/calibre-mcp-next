// How long a window of calibre_read_book may be (#385): owned by the report module, which sized it
// with the ADR-0010 budget, so the tool declares no number of its own.
import { describe, expect, it } from "vitest";
import { WINDOW_CHARS_LIMIT } from "../../../src/domain/reading/book-window.js";

describe("WINDOW_CHARS_LIMIT", () => {
  it("allows windows of 500 to 12,000 characters, 8,000 by default", () => {
    expect(WINDOW_CHARS_LIMIT).toEqual({ max: 12_000, default: 8000, min: 500 });
  });
});

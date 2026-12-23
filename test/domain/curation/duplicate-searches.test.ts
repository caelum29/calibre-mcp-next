// The Library searches that find a Book's Duplicates (#492): which Book sends none.
import { describe, expect, it } from "vitest";
import { duplicateSearches } from "../../../src/domain/curation/duplicate-searches.js";

describe("duplicateSearches", () => {
  it("sends no search for a Book whose title has no words and that has no ISBN", () => {
    expect(duplicateSearches({ id: 1, title: "", authors: [], identifiers: {} })).toEqual([]);
  });
});

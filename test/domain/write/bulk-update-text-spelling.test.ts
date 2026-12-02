// Domain seam (#284, ADR-0039): a Preview names each value it writes in the Library's spelling
// instead of the case asked for, one line each with the Field, the spelling written and the one asked,
// so the model and the human see why a Book gets `Sherlock Holmes` for `sherlock holmes`.
import { describe, expect, it } from "vitest";
import type { BulkUpdatePreview } from "../../../src/domain/write/bulk-update-report.js";
import { formatBulkUpdatePreview, formatBulkUpdateQuestion } from "../../../src/domain/write/bulk-update-text.js";

const wrap = (text: string) => `<<${text}>>`;

const SERIES =
  "series: writes `Sherlock Holmes`, as the Library spells it (asked `sherlock holmes`). To change its case on every Book, use calibre_rename_category_item.";
const SHELF =
  "#shelf: writes `Desk`, as the Library spells it (asked `desk`). To change its case on every Book, use calibre_rename_category_item.";

const preview: BulkUpdatePreview = {
  outcome: "preview",
  libraryId: "L",
  books: [
    {
      id: 1,
      title: "T1",
      authors: [],
      link: "l1",
      tags: { before: [], after: [] },
      fields: [{ field: "series", before: null, after: "Sherlock Holmes" }],
    },
  ],
  unchanged: [],
  notFound: [],
  confirmation: "tok",
  expiresAt: "E",
  librarySpellings: [
    { field: "series", asked: "sherlock holmes", written: "Sherlock Holmes" },
    { field: "#shelf", asked: "desk", written: "Desk" },
  ],
};

const lines = (text: string): string[] => text.split("\n");

describe("the Library spelling lines of a Preview", () => {
  it("follow the in-band Preview's first line, one per value", () => {
    expect(lines(formatBulkUpdatePreview(preview, wrap)).slice(1, 3)).toEqual([SERIES, SHELF]);
  });

  it("are in the form too, so the human reads them before saying yes", () => {
    expect(lines(formatBulkUpdateQuestion(preview)).slice(1, 3)).toEqual([SERIES, SHELF]);
  });

  it("are in a search Preview", () => {
    const search: BulkUpdatePreview = {
      ...preview,
      query: "tags:x",
      found: 1,
      unlistedCount: 0,
      unchangedCount: 0,
    };
    expect(lines(formatBulkUpdatePreview(search, wrap)).slice(1, 3)).toEqual([SERIES, SHELF]);
  });

  it("name no tool for an author, whose items calibre_rename_category_item does not take", () => {
    const authors: BulkUpdatePreview = {
      ...preview,
      librarySpellings: [{ field: "authors", asked: "jane austen", written: "Jane Austen" }],
    };
    expect(lines(formatBulkUpdatePreview(authors, wrap))[1]).toBe(
      "authors: writes `Jane Austen`, as the Library spells it (asked `jane austen`).",
    );
  });

  it("are absent when every value is written as asked", () => {
    const { librarySpellings: _, ...none } = preview;
    expect(formatBulkUpdatePreview(none, wrap)).not.toContain("as the Library spells it");
  });
});

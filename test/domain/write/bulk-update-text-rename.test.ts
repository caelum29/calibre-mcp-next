// Domain seam (#245): the reach line of a Preview whose rename changes only the case of a tag. Calibre
// keeps one tag per name in any case, so the tag changes on every Book that carries it (the #245
// recording): the in-band Preview and the form both say so, with how many Books are outside the
// Selection, right after their first line.
import { describe, expect, it } from "vitest";
import type { BulkUpdatePreview } from "../../../src/domain/write/bulk-update-report.js";
import { formatBulkUpdatePreview, formatBulkUpdateQuestion } from "../../../src/domain/write/bulk-update-text.js";

const wrap = (text: string) => `<<${text}>>`;

const REACH =
  'Renaming "python" to "Python" changes only its case, and Calibre keeps one tag per name in any case: the tag changes on every Book that carries it, 5 Books of Library L, 3 of them outside the Selection.';

const idsPreview: BulkUpdatePreview = {
  outcome: "preview",
  libraryId: "L",
  books: [{ id: 1, title: "T1", authors: [], link: "l1", tags: { before: ["python"], after: ["Python"] } }],
  unchanged: [],
  notFound: [],
  confirmation: "tok",
  expiresAt: "E",
  caseRenames: [{ from: "python", to: "Python", bookCount: 5, outsideCount: 3 }],
};

const searchPreview: BulkUpdatePreview = {
  outcome: "preview",
  libraryId: "L",
  books: idsPreview.books,
  query: 'tags:"=python"',
  found: 5,
  unlistedCount: 0,
  unchangedCount: 0,
  confirmation: "tok",
  expiresAt: "E",
  caseRenames: [{ from: "python", to: "Python", bookCount: 5, outsideCount: 0 }],
};

const secondLine = (text: string): string | undefined => text.split("\n")[1];

describe("the reach of a change of case", () => {
  it("is the in-band Preview's second line for book_ids", () => {
    expect(secondLine(formatBulkUpdatePreview(idsPreview, wrap))).toBe(REACH);
  });

  it("is the form's second line, so the human reads it before saying yes", () => {
    expect(secondLine(formatBulkUpdateQuestion(idsPreview))).toBe(REACH);
  });

  it("counts none outside a search Selection that finds every Book carrying the tag", () => {
    expect(secondLine(formatBulkUpdatePreview(searchPreview, wrap))).toBe(
      REACH.replace("3 of them outside", "0 of them outside"),
    );
  });

  it("has one line per change of case, and none without one", () => {
    const two: BulkUpdatePreview = {
      ...idsPreview,
      caseRenames: [
        { from: "python", to: "Python", bookCount: 5, outsideCount: 3 },
        { from: "ddd", to: "DDD", bookCount: 1, outsideCount: 0 },
      ],
    };
    const { caseRenames: _, ...none } = idsPreview;
    expect([
      formatBulkUpdatePreview(two, wrap).split("\n")[2],
      formatBulkUpdatePreview(none, wrap).includes("changes only its case"),
    ]).toEqual([
      'Renaming "ddd" to "DDD" changes only its case, and Calibre keeps one tag per name in any case: the tag changes on every Book that carries it, 1 Book of Library L, 0 of them outside the Selection.',
      false,
    ]);
  });
});

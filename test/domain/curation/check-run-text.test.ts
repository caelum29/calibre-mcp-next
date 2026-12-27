// Domain seam (#524): the text of a check run without a fence, which shows every value as it is.
import { describe, expect, it } from "vitest";
import { formatCheckRun } from "../../../src/domain/curation/check-run-text.js";
import type { MetadataCheckRun } from "../../../src/domain/curation/check-run.js";

const run: MetadataCheckRun = {
  libraryId: "My_Books",
  query: null,
  sentQuery: null,
  hints: [],
  bookIds: [4],
  checks: ["author_sort_mismatch"],
  matched: 1,
  booksRead: 1,
  capped: false,
  notFound: [],
  counts: [{ check: "author_sort_mismatch", count: 1 }],
  total: 1,
  offset: 0,
  issues: [
    {
      bookId: 4,
      title: "Emma",
      check: "author_sort_mismatch",
      severity: "info",
      message: "differs.",
      fix: { advice: "Verify first.", tool: "calibre_update_book", changes: { authorSort: "Austen, Jane" } },
    },
  ],
  nextCursor: null,
  writesOff: false,
};

describe("formatCheckRun without a fence", () => {
  it("shows the issue line and its call as they are", () => {
    expect(formatCheckRun(run).split("\n")).toContain(
      '- Book 4: Emma — author_sort_mismatch (info): differs. Fix: Verify first. Apply: calibre_update_book with book_id 4, author_sort "Austen, Jane".',
    );
  });
});

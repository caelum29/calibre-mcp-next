// The text of a calibre_find_duplicates run (#490, ADR-0010): what a text-only client reads of each
// group, the selection, the cap, the Books no Book has, and how to go on.
import { describe, expect, it } from "vitest";
import { DUPLICATES_WRITES_OFF_NOTE, formatDuplicateRun } from "../../../src/domain/curation/duplicate-run-text.js";
import type { DuplicateBook, DuplicateGroupReport, DuplicateRun } from "../../../src/domain/curation/duplicate-run.js";

const PRIDE: DuplicateGroupReport = {
  verdict: "same",
  books: [
    {
      id: 8,
      title: "Pride and Prejudice",
      authors: ["Jane Austen", "Anon"],
      formats: ["EPUB", "PDF"],
      isbn: "9780141439518",
      published: "1998-06-01",
      languages: ["eng", "fra"],
      selected: true,
    },
    {
      id: 16,
      title: "Pride & Prejudice",
      authors: [],
      formats: [],
      isbn: null,
      published: null,
      languages: [],
      selected: false,
    },
  ],
  shared: [{ fact: "same_isbn", bookIds: [8, 16], value: "9780141439518" }],
  differ: [{ fact: "languages_differ", bookIds: [8, 16], value: null }],
  targetId: 8,
  targetRule: "formats",
  sourceIds: [16],
};

const run = (over: Partial<DuplicateRun> = {}): DuplicateRun => ({
  libraryId: "My_Books",
  query: null,
  sentQuery: null,
  hints: [],
  bookIds: null,
  libraryBooks: 2,
  compared: 2,
  selected: 2,
  capped: false,
  notFound: [],
  total: 1,
  groups: [PRIDE],
  nextCursor: null,
  writesOff: false,
  ...over,
});

describe("formatDuplicateRun", () => {
  it("shows each group with its verdict, Books, facts and Target Book", () => {
    expect(formatDuplicateRun(run({ bookIds: [8], selected: 1 })).split("\n")).toEqual([
      "Compared 2 of the 2 Books in Library My_Books to find the Duplicates of book_ids 8 (1 in the Library): 1 Duplicate group.",
      "Showing 1 of 1 group. Merge a group with calibre_merge_books: its Target Book as target_id, its Source Books as source_ids.",
      "Group of Books 8, 16: verdict same",
      "- Book 8: Pride and Prejudice — Jane Austen & Anon | Formats EPUB, PDF | ISBN 9780141439518 | published 1998-06-01 | languages eng, fra",
      "- Book 16: Pride & Prejudice — no authors | no Formats | no ISBN (outside the selection)",
      "  Shared: same_isbn 9780141439518 (Books 8, 16)",
      "  Differ: languages_differ (Books 8, 16), likely a translation",
      "  Target Book 8 (rule formats: most Formats); Source Books 16.",
    ]);
  });

  // Spec #483 Q14: with the Write gate off calibre_merge_books is not listed, so only the note names it
  it("says how to merge a group with writes off in the closing note alone", () => {
    const lines = formatDuplicateRun(run({ writesOff: true })).split("\n");
    expect(lines[1]).toBe("Showing 1 of 1 group.");
    expect(lines.at(-1)).toBe(
      'Writes are off, so this server merges no Books: merge a group with calibre_merge_books once the user sets CALIBRE_MCP_ENABLE_WRITE=1 and restarts this server, or in Calibre with "Merge book records", deleting the other records, its Target Book selected first.',
    );
  });

  it("marks no Book outside the selection when the whole Library was asked for", () => {
    expect(formatDuplicateRun(run())).not.toContain("outside the selection");
    expect(formatDuplicateRun(run())).toContain("the Duplicates of every Book: 1 Duplicate group.");
  });

  it("names a query selection, the count it matched and the expression sent to Calibre", () => {
    const text = formatDuplicateRun(run({ query: "isbn:0141439513", sentQuery: "identifiers:isbn:x", selected: 1 }));
    expect(text).toContain("the Duplicates of query isbn:0141439513 (1 Book matched)");
    expect(text).toContain("identifiers:isbn:x");
    expect(text).toContain("(outside the selection)");
    expect(formatDuplicateRun(run({ query: "tags:x", selected: 3 }))).toContain("(3 Books matched)");
  });

  it("says nothing was found and how many Books were compared, with no page line", () => {
    const text = formatDuplicateRun(run({ total: 0, groups: [], compared: 7, libraryBooks: 7 }));
    expect(text.split("\n")).toEqual([
      "Compared 7 of the 7 Books in Library My_Books to find the Duplicates of every Book: 0 Duplicate groups.",
      "No Duplicates found among the 7 Books compared.",
    ]);
  });

  it("says a capped run over every Book compared nothing, and asks for a query or book_ids", () => {
    const capped = run({ capped: true, compared: 0, libraryBooks: 2345, total: 0, groups: [], selected: 0 });
    expect(formatDuplicateRun(capped).split("\n")).toEqual([
      "Compared 0 of the 2345 Books in Library My_Books to find the Duplicates of every Book: 0 Duplicate groups.",
      "Capped: Library My_Books holds 2345 Books, more than the 2000 a run over every Book compares, so no Books were compared. Pass query or book_ids to find the Duplicates of those Books.",
    ]);
  });

  it("says a capped selection holds too many Books, and asks to narrow it", () => {
    const capped = run({ capped: true, compared: 0, libraryBooks: 2345, total: 0, groups: [], selected: 2100 });
    expect(formatDuplicateRun({ ...capped, query: "tags:x" }).split("\n")).toEqual([
      "Compared 0 of the 2345 Books in Library My_Books to find the Duplicates of query tags:x: 0 Duplicate groups.",
      "Capped: the selection holds 2100 Books, more than the 2000 this tool compares in one run, so no Books were compared. Narrow query or book_ids.",
    ]);
  });

  it("names the book_ids no Book has, the writes-off line and the cursor, in that order", () => {
    const text = formatDuplicateRun(run({ notFound: [99, 100], writesOff: true, nextCursor: "abc" }));
    const lines = text.split("\n");
    expect(lines[1]).toBe("No Book has book_ids 99, 100.");
    expect(lines.slice(-2)).toEqual([DUPLICATES_WRITES_OFF_NOTE, "Next: cursor abc"]);
  });

  it("says a group shares or differs in nothing, and why each Target Book rule chose", () => {
    const rules = (["isbn", "fields", "lowest_id"] as const).map((targetRule) =>
      formatDuplicateRun(run({ groups: [{ ...PRIDE, shared: [], differ: [], targetRule }] })),
    );
    expect(rules[0]).toContain("  Shared: nothing\n  Differ: nothing\n");
    expect(rules.map((text) => text.split("\n").at(-1))).toEqual([
      "  Target Book 8 (rule isbn: a checksum-valid ISBN); Source Books 16.",
      "  Target Book 8 (rule fields: more filled Fields); Source Books 16.",
      "  Target Book 8 (rule lowest_id: the lowest id, all else equal); Source Books 16.",
    ]);
  });

  it("joins several Source Books, facts and book_ids, and names no sent expression for a query sent as written", () => {
    const third: DuplicateBook = {
      id: 20,
      title: "Pride",
      authors: [],
      formats: [],
      isbn: null,
      published: null,
      languages: [],
      selected: true,
    };
    const group: DuplicateGroupReport = {
      ...PRIDE,
      books: [...PRIDE.books, third],
      shared: [...PRIDE.shared, { fact: "same_authors", bookIds: [8, 20], value: null }],
      sourceIds: [16, 20],
    };
    const lines = formatDuplicateRun(run({ groups: [group], query: "tags:x", selected: 1 })).split("\n");
    expect(lines[1]).toMatch(/^Showing /);
    expect(lines).toContain("  Shared: same_isbn 9780141439518 (Books 8, 16); same_authors (Books 8, 20)");
    expect(lines.at(-1)).toBe("  Target Book 8 (rule formats: most Formats); Source Books 16, 20.");
    expect(formatDuplicateRun(run({ bookIds: [8, 9], selected: 2 }))).toContain("book_ids 8, 9 (2 in the Library)");
  });
});

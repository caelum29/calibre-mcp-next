// Added after the #243 mutation run: the whole text of each calibre_update_books result, pinned. The
// model acts on this text alone in clients that drop structuredContent (ADR-0010): the per-Book
// outcomes, where the change stopped, the retry_ids and the next call must all be in it.
import { describe, expect, it } from "vitest";
import { UNTRUSTED_FENCE_LEGEND } from "../../../src/domain/book-text/untrusted-fence.js";
import type { ContentServerError } from "../../../src/domain/content-server/content-server-error.js";
import {
  bulkUpdateBookIds,
  type BulkUpdate,
  type BulkUpdatePreview,
} from "../../../src/domain/write/bulk-update-report.js";
import {
  describeBulkConfirmationRefused,
  formatBulkUpdate,
  formatBulkUpdateDeclined,
  formatBulkUpdatePreview,
  formatBulkUpdateQuestion,
  formatNothingToChange,
} from "../../../src/domain/write/bulk-update-text.js";

const wrap = (text: string) => `<<${text}>>`;
const one = { id: 1, title: "T1", authors: ["A", "B"], link: "l1" };
const two = { id: 2, title: "T2", authors: [], link: "l2" };
const add = { before: [], after: ["x"] };
const LEGEND = `${UNTRUSTED_FENCE_LEGEND} Titles and authors as Calibre stores them:`;
const NEXT =
  'Show this list to the user. Only after the user says yes, call calibre_update_books again with the same book_ids, add_tags, remove_tags, rename_tags, tags and other Fields and confirmation "tok". It expires at E, and is refused if any of these Books changes first.';

const preview = (over: Partial<BulkUpdatePreview>): BulkUpdatePreview => ({
  outcome: "preview",
  libraryId: "L",
  books: [{ ...one, tags: { before: ["Python"], after: ["Python", "to-check"] } }],
  unchanged: [2, 3],
  notFound: [9],
  confirmation: "tok",
  expiresAt: "E",
  ...over,
});

const refused: ContentServerError = { code: "write_access_denied", retryable: false, url: "u", reason: "read-only" };
const dropped: ContentServerError = { code: "write_unconfirmed", retryable: false, url: "u" };

describe("formatBulkUpdatePreview", () => {
  it("lists one Book's diff, the unchanged and not found ids, the fenced names and the next call", () => {
    expect(formatBulkUpdatePreview(preview({}), wrap)).toBe(
      [
        "This is a preview, nothing changed yet: the tags of 1 Book of Library L would change.",
        '- Book 1: tags ["Python"] → ["Python","to-check"] (l1)',
        "Unchanged, as the change would leave them: Books 2, 3.",
        "Not found in Library L, so left out: 9.",
        LEGEND,
        "<<Book 1: T1, by A, B>>",
        NEXT,
      ].join("\n"),
    );
  });

  it("counts two Books, names a Book without authors, and leaves out empty id lines", () => {
    const books = [
      { ...one, tags: add },
      { ...two, tags: { before: ["x"], after: [] } },
    ];
    expect(formatBulkUpdatePreview(preview({ books, unchanged: [], notFound: [] }), wrap)).toBe(
      [
        "This is a preview, nothing changed yet: the tags of 2 Books of Library L would change.",
        '- Book 1: tags [] → ["x"] (l1)',
        '- Book 2: tags ["x"] → [] (l2)',
        LEGEND,
        "<<Book 1: T1, by A, B\nBook 2: T2>>",
        NEXT,
      ].join("\n"),
    );
  });
});

describe("formatBulkUpdateQuestion", () => {
  it("asks about each changing Book by title, with its link and diff", () => {
    expect(formatBulkUpdateQuestion(preview({ books: [{ ...one, tags: add }], unchanged: [2] }))).toBe(
      [
        "Change the tags of 1 Book in Library L?",
        '- Book 1: T1, by A, B (l1): tags [] → ["x"]',
        "Unchanged, as the change would leave them: Books 2.",
        "Not found in Library L, so left out: 9.",
      ].join("\n"),
    );
  });
});

describe("formatBulkUpdate", () => {
  it("gives the counts, where it stopped, each Book's outcome and the retry_ids", () => {
    const update: BulkUpdate = {
      outcome: "updated",
      libraryId: "L",
      notFound: [9],
      retryIds: [3, 4],
      books: [
        { ...one, outcome: "applied", tags: add, confirmedByReRead: true },
        { ...two, outcome: "unchanged" },
        { ...one, id: 3, outcome: "failed", tags: add, error: refused },
        { ...one, id: 4, outcome: "not_attempted", tags: add },
      ],
    };
    const text = formatBulkUpdate(update, wrap).split("\n");
    expect(text.slice(0, 4)).toEqual([
      "The tags of 4 Books of Library L were updated: 1 applied, 1 unchanged, 1 failed, 1 not_attempted.",
      "Stopped at Book 3, which Calibre did not write.",
      `- Book 1: applied, tags [] → ["x"] (l1); Calibre's answer was lost, and a read afterwards showed the tags`,
      "- Book 2: unchanged (l2)",
    ]);
    expect(text[4]).toMatch(
      /^- Book 3: failed \[write_access_denied\], tags \[\] → \["x"\] \(l1\): The Content Server at u refused the write: read-only\./,
    );
    expect(text.slice(5)).toEqual([
      '- Book 4: not_attempted, would be tags [] → ["x"] (l1)',
      "Not found in Library L, so left out: 9.",
      LEGEND,
      "<<Book 1: T1, by A, B",
      "Book 2: T2",
      "Book 3: T1, by A, B",
      "Book 4: T1, by A, B>>",
      "retry_ids: 3, 4. Call calibre_update_books with these as book_ids and the same add_tags, remove_tags, rename_tags, tags and other Fields for a new Preview.",
    ]);
  });

  it("says an Unconfirmed write is to check in Calibre, and gives no retry line without retry_ids", () => {
    const update: BulkUpdate = {
      outcome: "updated",
      libraryId: "L",
      notFound: [],
      retryIds: [],
      books: [
        { ...one, outcome: "applied", tags: add, confirmedByReRead: false },
        { ...two, outcome: "unconfirmed", tags: add, error: dropped },
      ],
    };
    const text = formatBulkUpdate(update, wrap).split("\n");
    expect(text.slice(0, 3)).toEqual([
      "The tags of 2 Books of Library L were updated: 1 applied, 1 unconfirmed.",
      "Stopped at Book 2, an Unconfirmed write: check its tags in Calibre before calling again for it.",
      '- Book 1: applied, tags [] → ["x"] (l1)',
    ]);
    expect(text[3]).toMatch(
      /^- Book 2: unconfirmed \[write_unconfirmed\], tags \[\] → \["x"\] \(l2\): The Content Server/,
    );
    expect(text.slice(4)).toEqual([LEGEND, "<<Book 1: T1, by A, B", "Book 2: T2>>"]);
  });

  it("says nothing of a stop when every Book was written", () => {
    const update: BulkUpdate = {
      outcome: "updated",
      libraryId: "L",
      notFound: [],
      retryIds: [],
      books: [{ ...one, outcome: "applied", tags: add, confirmedByReRead: false }],
    };
    expect(formatBulkUpdate(update, wrap).split("\n")[0]).toBe(
      "The tags of 1 Book of Library L were updated: 1 applied.",
    );
    expect(formatBulkUpdate(update, wrap)).not.toContain("Stopped");
  });
});

describe("the other outcomes", () => {
  it("says there is nothing to change and no confirmation is needed", () => {
    expect(
      formatNothingToChange({ outcome: "nothing_to_change", libraryId: "L", unchanged: [1, 2], notFound: [9] }),
    ).toBe(
      "Nothing to change (nothing_to_change), so no confirmation is needed: Books 1, 2 of Library L already are as the change would leave them.\nNot found in Library L, so left out: 9.",
    );
  });

  it("says the user declined and not to ask again", () => {
    expect(formatBulkUpdateDeclined({ outcome: "declined", libraryId: "L", bookIds: [1, 2] })).toBe(
      "The user declined: nothing changed. Books 1, 2 of Library L stay as they were. Do not call again unless the user asks.",
    );
  });

  it("names the Books of each report", () => {
    expect([
      bulkUpdateBookIds({ outcome: "declined", libraryId: "L", bookIds: [5] }),
      bulkUpdateBookIds({ outcome: "nothing_to_change", libraryId: "L", unchanged: [6], notFound: [] }),
      bulkUpdateBookIds(preview({})),
    ]).toEqual([[5], [6], [1]]);
  });
});

describe("describeBulkConfirmationRefused", () => {
  const NEW =
    "Nothing was changed. Call calibre_update_books without confirmation for a new Preview, and show it to the user again.";

  it.each([
    ["unreadable", "The confirmation is not one this server issued for calibre_update_books, or it was altered."],
    ["expired", "The confirmation has expired."],
    [
      "other_call",
      "The confirmation is for other book_ids, other add_tags, remove_tags, rename_tags, tags or other Fields, another query, or another Library than this call names.",
    ],
  ] as const)("explains %s and asks for a new Preview", (reason, cause) => {
    expect(describeBulkConfirmationRefused({ code: "confirmation_invalid", reason })).toBe(`${cause} ${NEW}`);
  });

  it("names the Books changed and gone since the Preview", () => {
    expect(
      describeBulkConfirmationRefused({
        code: "confirmation_invalid",
        reason: "books_changed",
        changed: [1, 2],
        gone: [3],
      }),
    ).toBe(`Books changed since the Preview: 1, 2. Books no longer in the Library: 3. ${NEW}`);
  });

  it("names only the gone Books when none changed", () => {
    expect(
      describeBulkConfirmationRefused({
        code: "confirmation_invalid",
        reason: "books_changed",
        changed: [],
        gone: [3],
      }),
    ).toBe(`Books no longer in the Library: 3. ${NEW}`);
  });

  it("names only the changed Books when none is gone", () => {
    expect(
      describeBulkConfirmationRefused({
        code: "confirmation_invalid",
        reason: "books_changed",
        changed: [4],
        gone: [],
      }),
    ).toBe(`Books changed since the Preview: 4. ${NEW}`);
  });
});

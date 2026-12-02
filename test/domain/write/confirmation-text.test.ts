// Domain seam (#289): the one text of a refused Confirmation, each reason for each Write tool that
// asks for one, word for word. The model acts on it alone, so the cause, what was not done and the
// next call must all be in it.
import { describe, expect, it } from "vitest";
import { BULK_UPDATE_CALL } from "../../../src/domain/write/bulk-update-text.js";
import type { ConfirmationRefused } from "../../../src/domain/write/confirmation.js";
import { describeConfirmationRefused } from "../../../src/domain/write/confirmation-text.js";
import { REMOVAL_CALL } from "../../../src/domain/write/removal.js";

const REMOVE_NEXT =
  "Nothing was removed. Call calibre_remove_books without confirmation for a new Preview, and show it to the user again.";
const UPDATE_NEXT =
  "Nothing was changed. Call calibre_update_books without confirmation for a new Preview, and show it to the user again.";

const invalid = (reason: "unreadable" | "expired" | "other_call"): ConfirmationRefused => ({
  code: "confirmation_invalid",
  reason,
});

const booksChanged = (
  changed: number[],
  gone: number[],
  found?: { previewed: number; now: number },
): ConfirmationRefused => ({
  code: "confirmation_invalid",
  reason: "books_changed",
  changed,
  gone,
  ...(found && { found }),
});

/** The causes whose words name no tool. */
const SHARED: [string, ConfirmationRefused, string][] = [
  ["expired", invalid("expired"), "The confirmation has expired."],
  [
    "Books changed and gone",
    booksChanged([4, 6], [3, 5]),
    "Books changed since the Preview: 4, 6. Books no longer in the Library: 3, 5.",
  ],
  ["only Books changed", booksChanged([4], []), "Books changed since the Preview: 4."],
  ["only Books gone", booksChanged([], [3]), "Books no longer in the Library: 3."],
  [
    "a search that finds another count",
    booksChanged([], [], { previewed: 3, now: 4 }),
    "The query now finds 4 Books; the Preview found 3.",
  ],
  [
    "a search that finds one Book",
    booksChanged([], [], { previewed: 2, now: 1 }),
    "The query now finds 1 Book; the Preview found 2.",
  ],
  [
    "a search that finds the same count",
    booksChanged([], [], { previewed: 3, now: 3 }),
    "The query still finds 3 Books, but since the Preview one of them changed, or another Book took one's place.",
  ],
];

describe("describeConfirmationRefused", () => {
  it.each([
    [
      "unreadable",
      invalid("unreadable"),
      "The confirmation is not one this server issued for calibre_remove_books, or it was altered.",
    ],
    [
      "other_call",
      invalid("other_call"),
      "The confirmation is for other book_ids or another Library than this call names.",
    ],
    ...SHARED,
  ] as const)("explains %s to calibre_remove_books", (_name, error, cause) => {
    expect(describeConfirmationRefused(error, REMOVAL_CALL)).toBe(`${cause} ${REMOVE_NEXT}`);
  });

  it.each([
    [
      "unreadable",
      invalid("unreadable"),
      "The confirmation is not one this server issued for calibre_update_books, or it was altered.",
    ],
    [
      "other_call",
      invalid("other_call"),
      "The confirmation is for other book_ids, other add_tags, remove_tags, rename_tags, tags or other Fields, another query, or another Library than this call names.",
    ],
    ...SHARED,
  ] as const)("explains %s to calibre_update_books", (_name, error, cause) => {
    expect(describeConfirmationRefused(error, BULK_UPDATE_CALL)).toBe(`${cause} ${UPDATE_NEXT}`);
  });
});

// Added after the #244 mutation run: the text of a search Selection's Preview, form, result and
// refusals, and of an applied change over the ~8K-token budget, word for word, so a dropped line,
// a wrong count or a lost branch shows.
import { describe, expect, it } from "vitest";
import { UNTRUSTED_FENCE_LEGEND } from "../../../src/domain/book-text/untrusted-fence.js";
import type { BookOutcome, BulkUpdate, SearchPreview } from "../../../src/domain/write/bulk-update-report.js";
import {
  describeBulkConfirmationRefused,
  formatBulkUpdate,
  formatBulkUpdateDeclined,
  formatBulkUpdatePreview,
  formatBulkUpdateQuestion,
  formatNothingToChange,
  RESULT_BUDGET_CHARS,
  summarisesBulkUpdate,
} from "../../../src/domain/write/bulk-update-text.js";
import { describeNoBookMatches } from "../../../src/domain/write/bulk-update.js";

const QUERY = "tags:Python";
const wrap = (text: string) => `<<${text}>>`;
const link = (id: number) => `http://calibre/#book_id=${id}`;
const changed = (id: number) => ({
  id,
  title: `Title ${id}`,
  authors: ["Ann"],
  link: link(id),
  tags: { before: ["Python"], after: ["Python", "x"] },
});

const searchPreview = (over: Partial<SearchPreview> = {}): SearchPreview => ({
  outcome: "preview",
  libraryId: "L",
  query: QUERY,
  found: 4,
  books: [changed(1), changed(2)],
  unlistedCount: 1,
  unchangedCount: 1,
  confirmation: "tok",
  expiresAt: "2026-11-30T12:10:00.000Z",
  ...over,
});

const previewText = (unlistedCount: number) => formatBulkUpdatePreview(searchPreview({ unlistedCount }), wrap);

describe("formatBulkUpdatePreview of a search", () => {
  it("names the query and counts, lists the first Books and one more, and how to apply it", () => {
    expect(formatBulkUpdatePreview(searchPreview(), wrap)).toBe(
      [
        'This is a preview, nothing changed yet: the query "tags:Python" finds 4 Books of Library L, and the tags of 3 Books would change.',
        `- Book 1: tags ["Python"] → ["Python","x"] (${link(1)})`,
        `- Book 2: tags ["Python"] → ["Python","x"] (${link(2)})`,
        "- and 1 more Book whose tags would change the same way.",
        "1 of the 4 Books already are as the change would leave them.",
        `${UNTRUSTED_FENCE_LEGEND} Titles and authors as Calibre stores them:`,
        "<<Book 1: Title 1, by Ann\nBook 2: Title 2, by Ann>>",
        'Show this to the user. Only after the user says yes, call calibre_update_books again with the same query, add_tags, remove_tags, rename_tags, tags and other Fields and confirmation "tok". It expires at 2026-11-30T12:10:00.000Z, and is refused if the query then finds other Books or any of them changes first.',
      ].join("\n"),
    );
  });

  it("says Books for more than one, and no more line when every changing Book is listed", () => {
    expect([previewText(2).includes("- and 2 more Books whose tags"), previewText(0).includes("more Book")]).toEqual([
      true,
      false,
    ]);
    expect(previewText(0).split("\n")[3]).toBe("1 of the 4 Books already are as the change would leave them.");
  });
});

describe("formatBulkUpdateQuestion of a search", () => {
  it("asks about every changing Book the query finds, by title, then the rest counted", () => {
    expect(formatBulkUpdateQuestion(searchPreview())).toBe(
      [
        'Change the tags of 3 Books that the query "tags:Python" finds in Library L?',
        `- Book 1: Title 1, by Ann (${link(1)}): tags ["Python"] → ["Python","x"]`,
        `- Book 2: Title 2, by Ann (${link(2)}): tags ["Python"] → ["Python","x"]`,
        "- and 1 more Book whose tags would change the same way.",
        "1 of the 4 Books already are as the change would leave them.",
      ].join("\n"),
    );
  });
});

const applied = (id: number): BookOutcome => ({ ...changed(id), outcome: "applied", confirmedByReRead: false });
const ids = (from: number, to: number) => Array.from({ length: to - from + 1 }, (_, i) => from + i);

/** An applied change over a query of `n` Books: the first `stop - 1` applied, then `last` for the rest. */
function update(n: number, stop: number, last: BookOutcome["outcome"] = "not_attempted"): BulkUpdate {
  const error = { code: "write_access_denied", retryable: false, url: "u", reason: "read-only" } as const;
  const books = ids(1, n).map((id): BookOutcome => {
    if (id < stop) return applied(id);
    if (id === stop) return { ...changed(id), outcome: last === "unconfirmed" ? "unconfirmed" : "failed", error };
    return last === "unchanged"
      ? { ...changed(id), outcome: "unchanged" }
      : { ...changed(id), outcome: "not_attempted" };
  });
  return { outcome: "updated", libraryId: "L", books, notFound: [], retryIds: ids(stop, n), query: QUERY };
}

describe("formatBulkUpdate over a query", () => {
  it("names the query and how to retry it in full text under the budget", () => {
    const text = formatBulkUpdate(update(3, 2), wrap);
    expect(text).toContain('The Books are the ones the query "tags:Python" found.');
    expect(text).toContain(
      "retry_ids: 2, 3. Call calibre_update_books with the same query, add_tags, remove_tags, rename_tags, tags and other Fields for a new Preview: the Books written already are then unchanged.",
    );
    expect(text).toContain(`- Book 1: applied, tags ["Python"] → ["Python","x"] (${link(1)})`);
  });

  it("lists only the failed Book in full past the budget, the rest by id", () => {
    const report = update(500, 400);
    const text = formatBulkUpdate(report, wrap);
    expect(summarisesBulkUpdate(report)).toBe(true);
    expect(text.split("\n").slice(1, 6)).toEqual([
      "Stopped at Book 400, which Calibre did not write.",
      'The Books are the ones the query "tags:Python" found.',
      "Too many Books to list each one (summarised), so only a Book that failed is shown with its change.",
      `Applied: Books ${ids(1, 399).join(", ")}.`,
      `Not attempted: Books ${ids(401, 500).join(", ")}.`,
    ]);
    expect(text.split("\n")[6]).toMatch(
      /^- Book 400: failed \[write_access_denied\], tags \["Python"\] → \["Python","x"\] /,
    );
    expect(text).toContain("<<Book 400: Title 400, by Ann>>");
    expect(text).not.toContain("Book 1: applied");
  });

  it("lists an Unconfirmed write in full and the unchanged Books by id past the budget", () => {
    const text = formatBulkUpdate(update(500, 400, "unconfirmed"), wrap);
    expect(text).toContain("- Book 400: unconfirmed [write_access_denied]");
    expect(formatBulkUpdate(update(500, 450, "unchanged"), wrap)).toContain(
      `Unchanged: Books ${ids(451, 500).join(", ")}.`,
    );
  });

  it("fences no names past the budget when no Book failed", () => {
    const allApplied: BulkUpdate = { ...update(500, 501), retryIds: [] };
    const text = formatBulkUpdate(allApplied, wrap);
    expect(text.split("\n")).toHaveLength(4);
    expect([text.includes(UNTRUSTED_FENCE_LEGEND), text.includes("Not attempted"), text.includes("Unchanged")]).toEqual(
      [false, false, false],
    );
  });

  it("summarises only past the budget, not at it", () => {
    const small = update(3, 4);
    expect(summarisesBulkUpdate(small)).toBe(false);
    expect(formatBulkUpdate(small, wrap).length).toBeLessThan(RESULT_BUDGET_CHARS);
  });
});

describe("the other texts of a search Selection", () => {
  it("says nothing changes for the Books the query finds, by count and id", () => {
    expect(
      formatNothingToChange({
        outcome: "nothing_to_change",
        libraryId: "L",
        unchanged: [1, 2],
        notFound: [],
        query: QUERY,
      }),
    ).toBe(
      'Nothing to change (nothing_to_change), so no confirmation is needed: the 2 Books the query "tags:Python" finds in Library L (1, 2) already are as the change would leave them.',
    );
  });

  it("says the Books the query finds stay as they were when the user declines", () => {
    expect(formatBulkUpdateDeclined({ outcome: "declined", libraryId: "L", bookIds: [], query: QUERY })).toBe(
      'The user declined: nothing changed. The Books the query "tags:Python" finds in Library L stay as they were. Do not call again unless the user asks.',
    );
  });

  it.each([
    [{ previewed: 3, now: 4 }, "The query now finds 4 Books; the Preview found 3."],
    [
      { previewed: 3, now: 3 },
      "The query still finds 3 Books, but since the Preview one of them changed, or another Book took one's place.",
    ],
  ])("explains a search Confirmation that no longer holds, %o", (found, text) => {
    expect(
      describeBulkConfirmationRefused({
        code: "confirmation_invalid",
        reason: "books_changed",
        changed: [],
        gone: [],
        found,
      }),
    ).toBe(
      `${text} Nothing was changed. Call calibre_update_books without confirmation for a new Preview, and show it to the user again.`,
    );
  });

  it("steers a query that finds nothing to calibre_find_books", () => {
    expect(describeNoBookMatches({ code: "book_not_found", query: QUERY, libraryId: "L" })).toBe(
      'The query "tags:Python" finds no Book in Library L. Try the search with calibre_find_books, then call again with a query that finds the Books.',
    );
  });
});

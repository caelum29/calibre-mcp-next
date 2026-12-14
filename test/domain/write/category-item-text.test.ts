// Domain seam (#240): the sentences of a Category item change the tool tests do not reach: merges that
// cover only some Books, series merges, long Previews, singular counts and each failure's next call.
import { describe, expect, it } from "vitest";
import type { ItemChange, ItemChangePreview } from "../../../src/domain/write/category-item-report.js";
import {
  describeItemInvalid,
  describeItemNotFound,
  describeItemUnconfirmed,
  describeTooOldForItems,
  formatItemApplied,
  formatItemDeclined,
  formatItemPreview,
  formatItemQuestion,
} from "../../../src/domain/write/category-item-text.js";

const rename: ItemChange = { libraryId: "lib", action: "rename", field: "tags", item: "Fiction", newName: "Novel" };
const remove: ItemChange = { libraryId: "lib", action: "remove", field: "tags", item: "Textbook" };

const aPreview = (over: Partial<ItemChangePreview> = {}): ItemChangePreview => ({
  outcome: "preview",
  change: rename,
  bookCount: 1,
  books: [{ id: 7, title: "A Christmas Carol", authors: ["Charles Dickens"], link: "http://calibre/7" }],
  otherBookCount: 0,
  changedSincePreview: false,
  confirmation: "token",
  expiresAt: "2026-12-02T10:00:00.000Z",
  ...over,
});

describe("formatItemQuestion", () => {
  it("asks for a rename in one screen: the Books, who keeps the item, each Book with its link", () => {
    expect(formatItemQuestion(aPreview())).toBe(
      [
        'Rename the tags item "Fiction" to "Novel" on 1 Book of Library lib?',
        "It reaches every Book that carries it; 0 other Books keep it.",
        "- Book 7: A Christmas Carol, by Charles Dickens (http://calibre/7)",
      ].join("\n"),
    );
  });

  it("says a merge that covers only some Books leaves the old item and its link", () => {
    const change = { ...rename, query: "id:7", newName: "Fantasy", mergesInto: 1 };

    expect(formatItemQuestion(aPreview({ change, otherBookCount: 1 }))).toContain(
      [
        'It reaches only the Books the query "id:7" finds; 1 other Book keeps it.',
        '1 Book already carries "Fantasy", so the changed Books join it; "Fiction" and its link in Calibre stay.',
      ].join("\n"),
    );
    expect(formatItemQuestion(aPreview({ change: { ...change, mergesInto: 2 }, otherBookCount: 2 }))).toContain(
      '2 Books already carry "Fantasy", so the changed Books join them;',
    );
  });

  it("says a series merge may renumber the Books, and no other merge does", () => {
    const series = { ...rename, field: "series", mergesInto: 2 } as const;

    expect(formatItemQuestion(aPreview({ change: series }))).toContain(
      '2 Books already carry "Novel", so this merges the two, and the link of "Fiction" in Calibre is dropped.\nCalibre may give these Books new numbers in the series.',
    );
    expect(formatItemQuestion(aPreview({ change: { ...rename, mergesInto: 2 } }))).not.toContain("new numbers");
    expect(formatItemQuestion(aPreview({ change: { ...rename, field: "series" } }))).not.toContain("new numbers");
  });

  it("counts the Books past the listed ones", () => {
    expect(
      formatItemQuestion(aPreview({ bookCount: 2 }))
        .split("\n")
        .at(-1),
    ).toBe("- and 1 more Book.");
    expect(
      formatItemQuestion(aPreview({ bookCount: 21 }))
        .split("\n")
        .at(-1),
    ).toBe("- and 20 more Books.");
  });

  it("says a change of case reaches every Book, and names the query it ignores", () => {
    const change = { ...rename, newName: "fiction" };
    const reach = "Only the case changes, which Calibre does on every Book that carries the item";

    expect(formatItemQuestion(aPreview({ change }))).toContain(`${reach}.\n`);
    expect(formatItemQuestion(aPreview({ change, ignoredQuery: "id:7" }))).toContain(
      `${reach}: the query does not limit it ("id:7").\n`,
    );
  });

  it("joins a Book's authors", () => {
    const books = [{ id: 10, title: "Dune", authors: ["Ann", "Bob"], link: "http://calibre/10" }];

    expect(formatItemQuestion(aPreview({ books }))).toContain("- Book 10: Dune, by Ann, Bob (http://calibre/10)");
  });

  it("names a Book without authors by its title alone", () => {
    const books = [{ id: 7, title: "A Christmas Carol", authors: [], link: "http://calibre/7" }];

    expect(formatItemQuestion(aPreview({ books }))).toContain("- Book 7: A Christmas Carol (http://calibre/7)");
  });

  it("says a remove keeps the Books and cannot be undone from the trash", () => {
    expect(formatItemQuestion(aPreview({ change: remove }))).toContain(
      'Remove the tags item "Textbook" from 1 Book of Library lib?\nIt reaches every Book that carries it; 0 other Books keep it.\nThe Books stay, but the item goes: Calibre\'s trash cannot bring it back.',
    );
  });
});

describe("formatItemPreview", () => {
  it("fences the titles and authors, and names the second call with its parameters", () => {
    const text = formatItemPreview(aPreview({ change: remove, bookCount: 2 }), (inner) => `<<${inner}>>`);

    expect(text).toMatch(/^This is a preview, nothing changed yet\. Remove the tags item "Textbook" from 2 Books/);
    expect(text).toContain("Titles and authors as Calibre stores them:\n<<");
    expect(text).toContain("- Book 7: http://calibre/7\n- and 1 more Book.");
    expect(text).toContain("<<Book 7: A Christmas Carol, by Charles Dickens>>");
    expect(text).toContain(
      'Only after the user says yes, call calibre_remove_category_item again with the same field, item and query and confirmation "token". It expires at 2026-12-02T10:00:00.000Z;',
    );
    expect(formatItemPreview(aPreview(), (inner) => inner)).toMatch(
      /^This is a preview, nothing changed yet\. Rename the tags item "Fiction" to "Novel" on 1 Book of/,
    );
    expect(formatItemPreview(aPreview(), (inner) => inner)).toContain(
      "call calibre_rename_category_item again with the same field, item, new_name and query and",
    );
  });
});

describe("formatItemApplied", () => {
  it("says only the change when it merged nothing and no query limited it", () => {
    expect(
      formatItemApplied({ outcome: "applied", change: rename, bookCount: 1, bookIds: [7], confirmedByReRead: false }),
    ).toBe('Renamed the tags item "Fiction" to "Novel" on 1 Book of Library lib.\nOutcome: renamed.');
  });

  it("names the query that limited the change and what the merge met", () => {
    const change = { ...rename, query: "id:7", mergesInto: 1 };

    expect(
      formatItemApplied({ outcome: "applied", change, bookCount: 1, bookIds: [7], confirmedByReRead: false }),
    ).toBe(
      [
        'Renamed the tags item "Fiction" to "Novel" on 1 Book of Library lib, among the ones the query "id:7" finds.',
        'Before it, 1 Book carried "Novel".',
        "Outcome: renamed.",
      ].join("\n"),
    );
  });
});

describe("formatItemDeclined", () => {
  it("repeats what was asked", () => {
    const plan = { action: "rename", field: "tags", item: "Fiction", newName: "Novel", query: "id:7" } as const;

    expect(formatItemDeclined({ outcome: "declined", libraryId: "lib", plan })).toBe(
      'The user declined: 0 Books changed. The tags item "Fiction" of Library lib stays as it was (asked: rename to "Novel") (query: "id:7"). Do not call again unless the user asks.',
    );
  });
});

describe("formatItemDeclined without a new name or query", () => {
  it("says only that the item stays", () => {
    const plan = { action: "remove", field: "tags", item: "Textbook" } as const;

    expect(formatItemDeclined({ outcome: "declined", libraryId: "lib", plan })).toContain("stays as it was. Do not");
  });
});

/** The refusal of a Field whose items cannot be changed. */
const unsupported = (field: string) =>
  describeItemInvalid({ code: "invalid_input", reason: "unsupported_field", field, supported: ["tags", "series"] });

describe("the failures", () => {
  it("says which names are empty, and the remove tool for an empty new_name", () => {
    expect(describeItemInvalid({ code: "invalid_input", reason: "empty_item" })).toContain("item is empty.");
    expect(describeItemInvalid({ code: "invalid_input", reason: "empty_new_name" })).toContain(
      "new_name is empty. Pass the new name; to take the item off its Books, use calibre_remove_category_item.",
    );
  });

  it("steers a remove of an author to the rename tool, and names the supported Fields for another Field", () => {
    expect(unsupported("authors")).toBe(
      "Calibre cannot remove an author: rename it, or merge it into another, with calibre_rename_category_item.",
    );
    expect(unsupported("rating")).toMatch(/tags, series\.$/);
  });

  it("counts the Books a query leaves out", () => {
    const missing = { code: "category_item_not_found", field: "tags", item: "Fiction", libraryId: "lib" } as const;

    expect(describeItemNotFound({ ...missing, elsewhere: 0 })).toContain(
      'No Book of Library lib carries the tags item "Fiction".',
    );
    expect(describeItemNotFound({ ...missing, elsewhere: 1 })).toContain("1 Book carries the tags item");
    expect(describeItemNotFound({ ...missing, elsewhere: 2 })).toContain("2 Books carry the tags item");
  });

  it("adds each Search hint of the query on its own line, and nothing when there is none (#639)", () => {
    const missing = { code: "category_item_not_found", field: "tags", item: "Fiction", libraryId: "lib" } as const;
    const alone = describeItemNotFound({ ...missing, elsewhere: 2 });

    expect(alone).toMatch(/leave it out to change every Book\.$/);
    expect(describeItemNotFound({ ...missing, elsewhere: 2, hints: ["first", "second"] })).toBe(
      `${alone}\nfirst\nsecond`,
    );
  });

  it("says what the Content Server answered to a change that may have been applied", () => {
    const lost = {
      code: "write_unconfirmed",
      retryable: false,
      url: "http://calibre",
      change: rename,
      bookCount: 3,
    } as const;

    expect(describeItemUnconfirmed(lost)).toContain(
      'The Content Server at http://calibre sent no answer to the change of the tags item "Fiction" on 3 Books,',
    );
    expect(describeItemUnconfirmed({ ...lost, status: 502 })).toContain("answered HTTP 502 to the change");
  });
});

describe("describeTooOldForItems (#385)", () => {
  it("points to calibre_update_books with the 500 Books one query may change", () => {
    const text = describeTooOldForItems({ code: "calibre_too_old", retryable: false, url: "http://x", needed: "9.18" });
    expect(text).toMatch(/ Until then, change the Books themselves with calibre_update_books, up to 500 per query\.$/);
  });
});

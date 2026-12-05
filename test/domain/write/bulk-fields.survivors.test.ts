// Added after the #246 mutation run: a tags replace names exactly the tags it adds and drops, so a
// list that only reorders or respells a Book's tags changes nothing; a Book whose several Fields
// change writes each of them; the text says "metadata" once a Field besides tags changes; a custom
// column the Library lacks is named with the Library and the columns it has.
import { describe, expect, it } from "vitest";
import type { BookSnapshot } from "../../../src/domain/book/book.js";
import type { ContentServerError } from "../../../src/domain/content-server/content-server-error.js";
import { planBooks } from "../../../src/domain/write/bulk-selection.js";
import { describeBulkInvalid } from "../../../src/domain/write/bulk-update.js";
import { changedFieldsOf, type BulkUpdate } from "../../../src/domain/write/bulk-update-report.js";
import { formatBulkUpdate } from "../../../src/domain/write/bulk-update-text.js";
import { changeTags } from "../../../src/domain/write/tag-ops.js";

const noOps = { renameTags: [], addTags: [], removeTags: [] };

describe("changeTags with a whole tag list", () => {
  it("names the tags it adds and the ones it drops", () => {
    expect(changeTags(["a", "b"], { ...noOps, replaceTags: ["b", "c"] })).toEqual({
      tags: ["b", "c"],
      added: ["c"],
      removed: ["a"],
    });
  });

  it("adds and drops nothing for the same tags in another order", () => {
    expect(changeTags(["a", "B"], { ...noOps, replaceTags: ["B", "a"] })).toEqual({
      tags: ["B", "a"],
      added: [],
      removed: [],
    });
  });

  it("counts a tag in another case as one added and one dropped, so the Book is written", () => {
    expect(changeTags(["Python"], { ...noOps, replaceTags: ["python"] })).toEqual({
      tags: ["python"],
      added: ["python"],
      removed: ["Python"],
    });
  });
});

const snapshot = (over: Partial<BookSnapshot> = {}): BookSnapshot => ({
  id: 1,
  title: "T",
  authors: ["A"],
  lastModified: "M",
  added: "A",
  tags: [],
  rating: 0,
  languages: ["eng"],
  customFields: [],
  ...over,
});

describe("planBooks", () => {
  it("writes every Field that changes on a Book, and none that does not", () => {
    const [plan] = planBooks([snapshot({ publisher: "P" })], noOps, { publisher: "P", series: "S", rating: 4 });
    expect(plan?.writes).toEqual({ series: "S", rating: 4 });
  });
});

const dropped: ContentServerError = { code: "write_unconfirmed", retryable: false, url: "u" };
const publisherDiff = [{ field: "publisher", before: null, after: "P" }];
const book = { id: 1, title: "T", authors: [], link: "l1", tags: { before: [], after: [] }, fields: publisherDiff };

const update = (books: BulkUpdate["books"]): BulkUpdate => ({
  outcome: "updated",
  libraryId: "L",
  books,
  notFound: [],
  retryIds: [],
});

describe("formatBulkUpdate with Fields", () => {
  it("says the metadata was updated, and what a read showed after a lost answer", () => {
    const text = formatBulkUpdate(update([{ ...book, outcome: "applied", confirmedByReRead: true }]), (t) => t);
    expect(text.split("\n").slice(0, 2)).toEqual([
      "The metadata of 1 Book of Library L were updated: 1 applied.",
      `- Book 1: applied, publisher null → "P" (l1); Calibre's answer was lost, and a read afterwards showed the metadata`,
    ]);
  });

  it("asks to check the metadata of an Unconfirmed write", () => {
    const text = formatBulkUpdate(update([{ ...book, outcome: "unconfirmed", error: dropped }]), (t) => t);
    expect(text).toContain("an Unconfirmed write: check its metadata in Calibre");
  });

  it("says metadata when one Book of several changes a Field besides tags", () => {
    const tagsOnly = { id: 2, title: "T", authors: [], link: "l2", tags: { before: [], after: ["x"] } };
    const books = update([
      { ...book, outcome: "applied", confirmedByReRead: false },
      { ...tagsOnly, outcome: "applied", confirmedByReRead: false },
    ]);
    expect(formatBulkUpdate(books, (t) => t)).toMatch(/^The metadata of 2 Books/);
  });

  it("asks to check the tags of an Unconfirmed write that changes only tags", () => {
    const tagsOnly = { id: 2, title: "T", authors: [], link: "l2", tags: { before: [], after: ["x"] } };
    const text = formatBulkUpdate(update([{ ...tagsOnly, outcome: "unconfirmed", error: dropped }]), (t) => t);
    expect(text).toContain("check its tags in Calibre");
  });
});

describe("describeBulkInvalid for a custom column", () => {
  const unknown = { code: "invalid_input" as const, reason: "unknown_custom_field" as const, unknown: ["#genre"] };

  it("names the Library and the custom columns it has", () => {
    expect(describeBulkInvalid({ ...unknown, known: ["#shelf", "#read"], libraryId: "L" })).toBe(
      "Library L has no custom column #genre that this tool can set (long-text columns are left out). Its custom columns: #shelf, #read. Check the names with calibre_get_book.",
    );
  });

  it("names each custom column the Library lacks", () => {
    expect(describeBulkInvalid({ ...unknown, unknown: ["#genre", "#mood"], known: [] })).toContain(
      "no custom column #genre, #mood that",
    );
  });

  it("says none when the Library has no column a call may set, and the Library when none is named", () => {
    expect(describeBulkInvalid({ ...unknown, known: [] })).toBe(
      "The Library has no custom column #genre that this tool can set (long-text columns are left out). Its custom columns: none. Check the names with calibre_get_book.",
    );
  });

  it("says the call changes nothing for a Field change that sets none", () => {
    expect(describeBulkInvalid({ code: "invalid_input", reason: "no_fields" })).toContain("The call changes nothing.");
  });
});

describe("changedFieldsOf", () => {
  const base = { id: 1, title: "T", authors: [], link: "l" };

  it("lists a tag list of the same length that changes, such as a change of case", () => {
    expect(changedFieldsOf({ ...base, tags: { before: ["python"], after: ["Python"] } })).toEqual([
      { field: "tags", before: ["python"], after: ["Python"] },
    ]);
  });

  it("lists no tags when they stay as they are", () => {
    expect(changedFieldsOf({ ...base, tags: { before: ["a"], after: ["a"] }, fields: publisherDiff })).toEqual(
      publisherDiff,
    );
  });
});

describe("formatBulkUpdate's diff values", () => {
  it("shows a long tag list whole and cuts a long Field value", () => {
    const tags = Array.from({ length: 30 }, (_, at) => `tag-${at}`);
    const long = "P".repeat(200);
    const fields = [{ field: "publisher", before: null, after: long }];
    const books = update([
      { ...book, tags: { before: [], after: tags }, fields, outcome: "applied", confirmedByReRead: false },
    ]);
    const line = formatBulkUpdate(books, (t) => t).split("\n")[1] ?? "";
    expect([line.includes(JSON.stringify(tags)), line.includes(long), line.includes("…")]).toEqual([true, false, true]);
  });
});

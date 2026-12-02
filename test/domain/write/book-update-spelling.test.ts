// Domain seam (#318, ADR-0039): one Book's FieldEdits in the Library's spelling: which Category values
// they write, the edits with each spelling in its place, and the line calibre_update_book's text gives
// per value written in another case than the one asked for.
import { describe, expect, it } from "vitest";
import type { CustomField } from "../../../src/domain/book/book.js";
import type { LibrarySpelling } from "../../../src/domain/library/category-item.js";
import { formatBookUpdate, type FieldEdits } from "../../../src/domain/write/book-update.js";
import { editsInLibrarySpelling, editValuesToSpell } from "../../../src/domain/write/library-spelling.js";

const COLUMNS: CustomField[] = [
  { key: "#shelf", name: "Shelf", datatype: "text", value: null },
  { key: "#saga", name: "Saga", datatype: "series", value: null },
  { key: "#status", name: "Status", datatype: "enumeration", value: null },
];

describe("editValuesToSpell", () => {
  it("names each tag, author, series, publisher and text or series column value once, tags first", () => {
    const edits: FieldEdits = {
      title: "T",
      authors: ["A", "B", "A"],
      tags: ["x", "y"],
      series: "S",
      seriesIndex: 2,
      publisher: "P",
      languages: ["eng"],
      customFields: { "#shelf": "Desk", "#saga": "Dune", "#status": "done" },
    };
    expect(editValuesToSpell(COLUMNS, edits)).toEqual({
      ok: true,
      value: [
        { field: "tags", name: "x" },
        { field: "tags", name: "y" },
        { field: "authors", name: "A" },
        { field: "authors", name: "B" },
        { field: "series", name: "S" },
        { field: "publisher", name: "P" },
        { field: "#shelf", name: "Desk" },
        { field: "#saga", name: "Dune" },
      ],
    });
  });

  it("names no value of a Field the edits clear or leave out", () => {
    expect(editValuesToSpell(COLUMNS, { tags: [], series: "", customFields: { "#shelf": null } })).toEqual({
      ok: true,
      value: [],
    });
  });

  it("refuses a custom column the Book lacks", () => {
    expect(editValuesToSpell(COLUMNS, { tags: ["x"], customFields: { "#genre": "SF" } })).toMatchObject({
      ok: false,
      error: { reason: "unknown_custom_field", unknown: ["#genre"] },
    });
  });
});

describe("editsInLibrarySpelling", () => {
  it("puts each spelling in its Field and keeps every other value", () => {
    const spellings: LibrarySpelling[] = [
      { field: "tags", asked: "x", written: "X" },
      { field: "series", asked: "s", written: "S" },
      { field: "#shelf", asked: "desk", written: "Desk" },
    ];
    const edits: FieldEdits = {
      title: "x",
      tags: ["x", "y"],
      authors: ["x"],
      series: "s",
      customFields: { "#shelf": "desk", "#status": "desk" },
    };
    expect(editsInLibrarySpelling(edits, spellings)).toStrictEqual({
      title: "x",
      tags: ["X", "y"],
      authors: ["x"],
      series: "S",
      customFields: { "#shelf": "Desk", "#status": "desk" },
    });
  });

  it("adds no Field the edits do not set", () => {
    expect(editsInLibrarySpelling({ rating: 4 }, [])).toStrictEqual({ rating: 4 });
  });
});

describe("formatBookUpdate with Library spellings", () => {
  const update = { libraryId: "L", bookId: 3, title: "T", confirmedByReRead: false };
  const series: LibrarySpelling = { field: "series", asked: "sherlock holmes", written: "Sherlock Holmes" };
  const SERIES =
    "series: wrote `Sherlock Holmes`, as the Library spells it (asked `sherlock holmes`). To change its case on every Book, use calibre_rename_category_item.";

  it("gives one line per value after the first line, before the changed Fields", () => {
    const changed = [{ field: "series", before: null, after: "Sherlock Holmes" }];
    expect(formatBookUpdate({ ...update, changed, librarySpellings: [series] }).split("\n")).toEqual([
      "Updated Book 3 in Library L: T. Changed: series.",
      SERIES,
      '- series: null → "Sherlock Holmes"',
    ]);
  });

  it("gives the line when no Field changed", () => {
    expect(formatBookUpdate({ ...update, changed: [], librarySpellings: [series] }).split("\n")).toEqual([
      "Updated Book 3 in Library L: T. No Field changed: each already held the value asked for.",
      SERIES,
    ]);
  });

  it("names no tool for an author, whose items calibre_rename_category_item does not take", () => {
    const authors: LibrarySpelling = { field: "authors", asked: "jane austen", written: "Jane Austen" };
    expect(formatBookUpdate({ ...update, changed: [], librarySpellings: [authors] }).split("\n")[1]).toBe(
      "authors: wrote `Jane Austen`, as the Library spells it (asked `jane austen`).",
    );
  });
});

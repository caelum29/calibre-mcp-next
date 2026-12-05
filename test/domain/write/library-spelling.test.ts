// The pure parts of #284's Library spelling (ADR-0039), carried over from the #245 tests of
// tagsToSpell and inLibrarySpelling: which Category values a change writes, the spelling the
// Selection gives, and the change with each spelling in its place, the `to` of every rename included
// (a change of case alone never gets this far: #240 refuses it).
import { describe, expect, it } from "vitest";
import type { BookSnapshot, CustomField } from "../../../src/domain/book/book.js";
import type { LibrarySpelling } from "../../../src/domain/library/category-item.js";
import { planChange } from "../../../src/domain/write/bulk-selection.js";
import type { BulkChange } from "../../../src/domain/write/bulk-update.js";
import {
  differingSpellings,
  inLibrarySpelling,
  selectionSpelling,
  valuesToSpell,
} from "../../../src/domain/write/library-spelling.js";

const rename = (from: string, to: string) => ({ from, to });

const SHELF: CustomField = { key: "#shelf", name: "Shelf", datatype: "text", value: null };
const GENRES: CustomField = { key: "#genres", name: "Genres", datatype: "text", value: null };
const STATUS: CustomField = { key: "#status", name: "Status", datatype: "enumeration", value: null };
const PAGES: CustomField = { key: "#pages", name: "Pages", datatype: "int", value: null };

const book = (id: number, over: Partial<BookSnapshot> = {}): BookSnapshot => ({
  id,
  title: `T${id}`,
  authors: [],
  lastModified: "2026-11-26T07:50:17+00:00",
  added: "2026-11-26T07:39:59+00:00",
  tags: [],
  rating: 0,
  languages: [],
  customFields: [SHELF, GENRES, STATUS, PAGES],
  ...over,
});

const change = (over: Partial<BulkChange> = {}): BulkChange => ({
  renameTags: [],
  addTags: [],
  removeTags: [],
  ...over,
});

describe("valuesToSpell", () => {
  it("names each added tag and the to of every rename", () => {
    const tags = change({ renameTags: [rename("a", "b"), rename("python", "python")], addTags: ["x"] });
    expect(valuesToSpell([book(1)], tags)).toEqual({
      ok: true,
      value: [
        { field: "tags", name: "x" },
        { field: "tags", name: "b" },
        { field: "tags", name: "python" },
      ],
    });
  });

  it("names each tag of a replace, each author, series, publisher and text column value, once", () => {
    const fields = change({
      replaceTags: ["P", "P"],
      fields: {
        authors: ["A", "B"],
        series: "S",
        publisher: "Pub",
        customFields: { "#shelf": "Desk", "#genres": ["SF", "Noir"], "#status": "done", "#pages": 3 },
      },
    });
    expect(valuesToSpell([book(1)], fields)).toEqual({
      ok: true,
      value: [
        { field: "tags", name: "P" },
        { field: "authors", name: "A" },
        { field: "authors", name: "B" },
        { field: "series", name: "S" },
        { field: "publisher", name: "Pub" },
        { field: "#shelf", name: "Desk" },
        { field: "#genres", name: "SF" },
        { field: "#genres", name: "Noir" },
      ],
    });
  });

  it("names no empty value, which clears the Field", () => {
    const cleared = change({ fields: { series: "", publisher: "", customFields: { "#shelf": "", "#genres": null } } });
    expect(valuesToSpell([book(1)], cleared)).toEqual({ ok: true, value: [] });
  });

  it("keeps one value per Field, so a name in two Fields is named twice", () => {
    const twice = change({ addTags: ["Dune"], fields: { series: "Dune" } });
    expect(valuesToSpell([book(1)], twice)).toEqual({
      ok: true,
      value: [
        { field: "tags", name: "Dune" },
        { field: "series", name: "Dune" },
      ],
    });
  });

  it("knows no custom column without a Book, and refuses one the call names", () => {
    expect(valuesToSpell([], change({ fields: { customFields: { "#shelf": "Desk" } } }))).toMatchObject({
      ok: false,
      error: { reason: "unknown_custom_field", known: [] },
    });
  });

  it("refuses a custom column the Library lacks before naming any value", () => {
    const unknown = change({ addTags: ["x"], fields: { customFields: { "#genre": "SF" } } });
    expect(valuesToSpell([book(1)], unknown)).toMatchObject({ ok: false, error: { reason: "unknown_custom_field" } });
  });
});

describe("selectionSpelling", () => {
  it("gives the spelling of the first Book that carries the value in any case", () => {
    const books = [book(1, { tags: ["x"] }), book(2, { series: { name: "Dune", index: 1 } })];
    expect([
      selectionSpelling(books, { field: "series", name: "DUNE" }),
      selectionSpelling(books, { field: "tags", name: "dune" }),
    ]).toEqual(["Dune", undefined]);
  });
});

describe("inLibrarySpelling", () => {
  const spellings: LibrarySpelling[] = [
    { field: "tags", asked: "x", written: "X" },
    { field: "tags", asked: "d", written: "D" },
    { field: "series", asked: "s", written: "S" },
    { field: "publisher", asked: "p", written: "P" },
    { field: "authors", asked: "a", written: "A" },
    { field: "#shelf", asked: "desk", written: "Desk" },
    { field: "#genres", asked: "sf", written: "SF" },
  ];

  it("puts each tag spelling in its place and keeps a tag no spelling names", () => {
    const tags = change({
      renameTags: [rename("a", "b"), rename("x", "x"), rename("c", "d")],
      addTags: ["x", "y"],
      removeTags: ["x"],
    });
    expect(inLibrarySpelling(tags, spellings)).toEqual({
      renameTags: [rename("a", "b"), rename("x", "X"), rename("c", "D")],
      addTags: ["X", "y"],
      removeTags: ["x"],
    });
  });

  it("spells a replaced list and every Category Field, leaving the other Fields and an enumeration as given", () => {
    const fields = change({
      replaceTags: ["x", "z"],
      fields: {
        authors: ["a", "b"],
        series: "s",
        publisher: "p",
        rating: 4,
        customFields: { "#shelf": "desk", "#genres": ["sf", "noir"], "#status": "desk", "#pages": 3 },
      },
    });
    expect(inLibrarySpelling(fields, spellings)).toEqual({
      renameTags: [],
      addTags: [],
      removeTags: [],
      replaceTags: ["X", "z"],
      fields: {
        authors: ["A", "b"],
        series: "S",
        publisher: "P",
        rating: 4,
        customFields: { "#shelf": "Desk", "#genres": ["SF", "noir"], "#status": "desk", "#pages": 3 },
      },
    });
  });

  it("adds no Field the call does not set", () => {
    expect(inLibrarySpelling(change({ fields: { rating: 4 } }), spellings)).toStrictEqual(
      change({ fields: { rating: 4 } }),
    );
  });
});

describe("differingSpellings", () => {
  it("keeps only the values whose spelling differs from the one asked for", () => {
    const same: LibrarySpelling = { field: "tags", asked: "x", written: "x" };
    const other: LibrarySpelling = { field: "tags", asked: "y", written: "Y" };
    expect(differingSpellings([same, other])).toEqual([other]);
  });
});

describe("planChange", () => {
  it("knows no custom column without a Book, and refuses one the change sets", () => {
    const shelf = change({ fields: { customFields: { "#shelf": "Desk" } } });
    expect(planChange([], shelf, [])).toMatchObject({
      ok: false,
      error: { reason: "unknown_custom_field", known: [] },
    });
  });

  it("plans each Book with the change's values in the Library's spelling", () => {
    const planned = planChange([book(1)], change({ fields: { series: "dune" } }), [
      { field: "series", asked: "dune", written: "Dune" },
    ]);
    expect(planned.ok && planned.value.map((p) => p.writes)).toEqual([{ series: "Dune" }]);
  });
});

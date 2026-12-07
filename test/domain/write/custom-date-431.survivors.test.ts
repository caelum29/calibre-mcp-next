// Added after the #431 mutation run: a Book's custom date columns are the ones of datatype datetime
// and no other, a custom date cleared reads as null in a diff, and a custom date is trimmed before its
// form is checked, as pubdate is.
import { describe, expect, it } from "vitest";
import type { BookSnapshot } from "../../../src/domain/book/book.js";
import { fieldChangesOf, fieldDiff } from "../../../src/domain/write/book-update.js";
import { planBooks } from "../../../src/domain/write/bulk-selection.js";

const noOps = { renameTags: [], addTags: [], removeTags: [] };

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

describe("planBooks on a Book with a custom date and a custom number", () => {
  it("changes nothing when the Book holds the day and the number asked for", () => {
    const book = snapshot({
      customFields: [
        { key: "#read", name: "Read", datatype: "datetime", value: "2026-02-28T22:00:00+00:00" },
        { key: "#pages", name: "Pages", datatype: "int", value: 300 },
      ],
    });
    const [plan] = planBooks([book], noOps, { "#read": "2026-03-01", "#pages": 300 });
    expect(plan?.changes).toBe(false);
  });
});

describe("fieldDiff of a custom date the write cleared", () => {
  it("shows the cleared value as null when the answer leaves the column out", () => {
    const before = { "#read": "2026-02-28T22:00:00+00:00" };
    expect(fieldDiff({ before, after: {} }, { "#read": null }, ["#read"])).toEqual([
      { field: "#read", before: "2026-03-01", after: null },
    ]);
  });
});

describe("a custom date with spaces around it", () => {
  it('takes a day and a clear as " 2026-03-01 " and " "', () => {
    const columns = [{ key: "#read", name: "Read", datatype: "datetime", value: null }] as const;
    expect([
      fieldChangesOf(columns, { customFields: { "#read": " 2026-03-01 " } }),
      fieldChangesOf(columns, { customFields: { "#read": " " } }),
    ]).toEqual([
      { ok: true, value: { "#read": "2026-03-01" } },
      { ok: true, value: { "#read": null } },
    ]);
  });
});

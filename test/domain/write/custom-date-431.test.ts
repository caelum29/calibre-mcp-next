// Domain seams (#431): a custom date column (`#read`, datatype datetime) is written, checked and shown
// as the calendar day the human set. Calibre stores a day as local midnight in UTC: the recording of
// `{"#read": "2026-03-01"}` on Book 13 reads back `2026-02-28T22:00:00+00:00` (UTC+2).
import { describe, expect, it } from "vitest";
import type { CustomField } from "../../../src/domain/book/book.js";
import {
  changesHeld,
  fieldChangesOf,
  fieldDiff,
  pendingDiff,
  type CustomValue,
} from "../../../src/domain/write/book-update.js";
import { describeFieldRefusal } from "../../../src/domain/write/field-edit-rules.js";

const COLUMNS: CustomField[] = [
  { key: "#read", name: "Read", datatype: "datetime", value: null },
  { key: "#shelf", name: "Shelf", datatype: "text", value: null },
];

const written = (value: CustomValue) => fieldChangesOf(COLUMNS, { customFields: { "#read": value } });

describe("Field edit rules of a custom date column (#431)", () => {
  it("takes a real day as it is: Calibre does not move a custom date's 1st", () => {
    expect(written("2026-03-01")).toEqual({ ok: true, value: { "#read": "2026-03-01" } });
  });

  it("pins a year and a year-month to their first day", () => {
    expect([written("2020"), written("2020-05")]).toEqual([
      { ok: true, value: { "#read": "2020-01-01" } },
      { ok: true, value: { "#read": "2020-05-01" } },
    ]);
  });

  it('clears it for "" and for null', () => {
    expect([written(""), written(null)]).toEqual([
      { ok: true, value: { "#read": null } },
      { ok: true, value: { "#read": null } },
    ]);
  });

  it.each<CustomValue>([
    "2026-03-01T10:00:00Z",
    "2026-03-01T10:00",
    "May 2020",
    "2020-13",
    "05/06/2020",
    "2021-02-29",
    2020,
    true,
    ["2020"],
  ])("refuses %j, naming the column and the value", (value) => {
    expect(written(value)).toEqual({
      ok: false,
      error: { code: "invalid_input", reason: "malformed_custom_date", field: "#read", value },
    });
  });

  it("leaves a text column's string as typed", () => {
    expect(fieldChangesOf(COLUMNS, { customFields: { "#shelf": "May 2020" } })).toEqual({
      ok: true,
      value: { "#shelf": "May 2020" },
    });
  });

  it("says what to pass instead", () => {
    expect(
      describeFieldRefusal({
        code: "invalid_input",
        reason: "malformed_custom_date",
        field: "#read",
        value: "2026-03-01T10:00",
      }),
    ).toBe(
      '#read "2026-03-01T10:00" is not a date a custom date column takes. Pass a day (2026-03-01), a year (2026) or a year-month (2026-03), with no time of day, or "" or null to clear it.',
    );
  });
});

describe("whether a custom date holds the day asked for (#431)", () => {
  const STORED = "2026-02-28T22:00:00+00:00";

  it("holds the day of the stored instant, and no day beside it", () => {
    expect(
      ["2026-03-01", "2026-02-28", "2026-03-02"].map((day) =>
        changesHeld({ "#read": STORED }, { "#read": day }, ["#read"]),
      ),
    ).toEqual([true, false, false]);
  });

  it("holds a clear when it reads back cleared", () => {
    expect([
      changesHeld({ "#read": null }, { "#read": null }, ["#read"]),
      changesHeld({ "#read": STORED }, { "#read": null }, ["#read"]),
    ]).toEqual([true, false]);
  });

  it("confirms a write whose answer was lost when the re-read holds the day", () => {
    expect(changesHeld({ "#read": STORED }, { "#read": "2026-03-01" }, ["#read"])).toBe(true);
  });

  it("shows no pending change on a Book that already holds the day", () => {
    expect(pendingDiff({ "#read": STORED }, { "#read": "2026-03-01" }, ["#read"])).toEqual([]);
  });
});

describe("a date in a diff is the day the human set (#431)", () => {
  it("shows a pending custom date and pubdate as days, before and after", () => {
    const stored = { "#read": "2026-02-28T22:00:00+00:00", pubdate: "2018-12-30T22:00:00+00:00" };
    expect(pendingDiff(stored, { "#read": "2026-03-02", pubdate: "2020-05-01" }, ["#read"])).toEqual([
      { field: "#read", before: "2026-03-01", after: "2026-03-02" },
      { field: "pubdate", before: "2018-12-31", after: "2020-05-01" },
    ]);
  });

  it("shows a written custom date and pubdate as days, an empty one as it is", () => {
    const before = { "#read": null, pubdate: "2018-12-30T22:00:00+00:00" };
    const after = { "#read": "2026-02-28T22:00:00+00:00", pubdate: "2020-05-01T21:00:00+00:00" };
    expect(fieldDiff({ before, after }, { "#read": "2026-03-01", pubdate: "2020-05-02" }, ["#read"])).toEqual([
      { field: "#read", before: null, after: "2026-03-01" },
      { field: "pubdate", before: "2018-12-31", after: "2020-05-02" },
    ]);
  });

  it("keeps a text column's value as stored", () => {
    const stored = { "#shelf": "2026-02-28T22:00:00+00:00" };
    expect(pendingDiff(stored, { "#shelf": "Desk" }, ["#read"])).toEqual([
      { field: "#shelf", before: "2026-02-28T22:00:00+00:00", after: "Desk" },
    ]);
  });
});

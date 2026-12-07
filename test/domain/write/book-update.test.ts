// Domain seam (#32): whether a Book read back holds what a write asked for (ADR-0027), adapted from
// the Old server's changesSatisfied cases (test/domain/book-fields.test.ts at dfe9a8e): custom
// columns are verifiable now, since /ajax/book carries them. And the text of an update.
import { describe, expect, it } from "vitest";
import {
  changesFor,
  changesHeld,
  describeInvalidInput,
  formatBookUpdate,
  storedFieldsOf,
} from "../../../src/domain/write/book-update.js";
import { aBook } from "../../fakes/builders.js";

const stored = (over: Parameters<typeof aBook>[0] = {}) =>
  storedFieldsOf(
    aBook({
      tags: ["old"],
      customFields: [{ key: "#shelf", name: "Shelf", datatype: "text", value: "Desk" }],
      ...over,
    }),
  );

describe("changesHeld", () => {
  it("is satisfied when the re-read equals the intended values", () => {
    expect(changesHeld(stored({ publisher: "New" }), { publisher: "New" }, [])).toBe(true);
  });

  it("is satisfied when Calibre added a time to a date-only pubdate", () => {
    expect(changesHeld(stored({ published: "2002-01-15T00:00:00+00:00" }), { pubdate: "2002-01-15" }, [])).toBe(true);
  });

  it("is not satisfied when the re-read still shows the old value", () => {
    expect(changesHeld(stored({ publisher: "Old" }), { publisher: "New" }, [])).toBe(false);
  });

  it("is satisfied when a clear landed and Calibre reads the field back as absent", () => {
    expect(changesHeld(stored(), { publisher: "" }, [])).toBe(true);
  });

  it("is satisfied when identifiers read back in a different key order", () => {
    expect(
      changesHeld(stored({ identifiers: { isbn: "1", amazon: "2" } }), { identifiers: { amazon: "2", isbn: "1" } }, []),
    ).toBe(true);
  });

  it("requires EVERY requested field to have landed", () => {
    expect(changesHeld(stored({ publisher: "New" }), { publisher: "New", tags: ["new"] }, [])).toBe(false);
  });

  it("verifies a custom column, which the Old server could not", () => {
    expect([changesHeld(stored(), { "#shelf": "Desk" }, []), changesHeld(stored(), { "#shelf": "Attic" }, [])]).toEqual(
      [true, false],
    );
  });

  it("takes tags and languages as a case-insensitive set, as Calibre sorts them and keeps its spelling", () => {
    const back = stored({ tags: ["Classic", "fiction"], languages: ["ukr", "eng"] });
    expect(changesHeld(back, { tags: ["Fiction", "classic"], languages: ["eng", "ukr"] }, [])).toBe(true);
    expect(changesHeld(back, { tags: ["Fiction"] }, [])).toBe(false);
  });

  it("takes authors in order, case-insensitively, an `A & B` entry as two", () => {
    const back = stored({ authors: ["Jane Austen", "Mark Twain"] });
    expect(changesHeld(back, { authors: ["jane austen & mark twain"] }, [])).toBe(true);
    expect(changesHeld(back, { authors: ["Mark Twain", "Jane Austen"] }, [])).toBe(false);
  });

  it("strips spaces around a value and drops empty list entries, as Calibre stores them", () => {
    const back = stored({ title: "T", tags: ["Classic"] });
    expect(changesHeld(back, { title: " T ", tags: [" Classic ", ""] }, [])).toBe(true);
  });

  it("needs every tag asked for, and none missing from the read", () => {
    expect(changesHeld(stored({ tags: ["Fiction"] }), { tags: ["Fiction", "Classic"] }, [])).toBe(false);
    expect(changesHeld(stored({ tags: [] }), { tags: ["Fiction"] }, [])).toBe(false);
  });

  it("keeps a tag with an ampersand whole; only authors are split", () => {
    expect(changesHeld(stored({ tags: ["Rock", "Roll"] }), { tags: ["Rock & Roll"] }, [])).toBe(false);
  });

  it("is not satisfied when the read has no value for a list Field", () => {
    expect([changesHeld({}, { tags: ["Fiction"] }, []), changesHeld({}, { authors: ["A"] }, [])]).toEqual([
      false,
      false,
    ]);
  });

  it("needs each author in place", () => {
    expect(changesHeld(stored({ authors: ["A", "B"] }), { authors: ["A", "C"] }, [])).toBe(false);
  });

  it("needs as many authors as asked for", () => {
    expect(changesHeld(stored({ authors: ["A"] }), { authors: ["A", "B"] }, [])).toBe(false);
  });

  it("allows a day's shift for pubdate only", () => {
    expect(changesHeld(stored({ title: "2020-05-11" }), { title: "2020-05-10" }, [])).toBe(false);
  });

  it("takes a rating and a series index as numbers", () => {
    const back = stored({ rating: 4, series: { name: "S", index: 2 } });
    expect(changesHeld(back, { rating: 4, series_index: 2, series: "S" }, [])).toBe(true);
    expect(changesHeld(back, { rating: 3 }, [])).toBe(false);
  });
});

describe("changesFor", () => {
  it("lists the built-in Fields in a fixed order, then the custom columns", () => {
    const result = changesFor(
      aBook({ customFields: [{ key: "#shelf", name: "Shelf", datatype: "text", value: null }] }),
      {
        customFields: { "#shelf": "Desk" },
        languages: ["eng"],
        title: "T",
        rating: 4,
      },
    );
    expect(result.ok && Object.keys(result.value)).toEqual(["title", "rating", "languages", "#shelf"]);
  });
});

describe("formatBookUpdate", () => {
  const update = { libraryId: "L", bookId: 3, title: "T\nU", confirmedByReRead: false };

  it("names every changed Field, one line each", () => {
    const changed = [
      { field: "tags", before: [], after: ["a"] },
      { field: "rating", before: 0, after: 4 },
    ];
    expect(formatBookUpdate({ ...update, changed })).toBe(
      ["Updated Book 3 in Library L: T U. Changed: tags, rating.", '- tags: [] → ["a"]', "- rating: 0 → 4"].join("\n"),
    );
  });

  it("shows a value of exactly the longest length whole", () => {
    const text = formatBookUpdate({ ...update, changed: [{ field: "title", before: "a".repeat(118), after: "b" }] });
    expect(text.split("\n")[1]).toBe(`- title: "${"a".repeat(118)}" → "b"`);
  });

  it("says no Field changed when the diff is empty", () => {
    expect(formatBookUpdate({ ...update, changed: [] })).toBe(
      "Updated Book 3 in Library L: T U. No Field changed: each already held the value asked for.",
    );
  });

  it("cuts a long value short", () => {
    const text = formatBookUpdate({ ...update, changed: [{ field: "title", before: "a".repeat(200), after: "b" }] });
    expect(text.split("\n")[1]).toBe(`- title: "${"a".repeat(118)}… → "b"`);
  });

  it("says the write was confirmed by a re-read, and not to send it again", () => {
    const text = formatBookUpdate({ ...update, changed: [], confirmedByReRead: true });
    expect(text).toContain("Confirmed by re-read");
    expect(text).toContain("Do not send it again.");
  });
});

describe("describeInvalidInput", () => {
  it("names the unknown custom columns and the ones the Book has", () => {
    const error = {
      code: "invalid_input",
      reason: "unknown_custom_field",
      unknown: ["#a", "#b"],
      known: ["#shelf", "#read"],
    } as const;
    expect(describeInvalidInput({ ...error, unknown: [...error.unknown], known: [...error.known] })).toBe(
      "The Book has no custom column #a, #b that this tool can set (long-text columns are left out). Its custom columns: #shelf, #read. Check the names with calibre_get_book.",
    );
  });
});

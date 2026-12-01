// Domain seam (#246): the checks a calibre_update_books call with Fields passes before anything is
// read. Fields set to one value for every Book are allowed; title, identifiers and series_index are
// one Book's own and steer to calibre_update_book; tags (a whole list) never mixes with a tag operation.
import { describe, expect, it } from "vitest";
import {
  canonicalChange,
  describeBulkUpdateInvalid,
  planBulkUpdate,
  type BulkUpdateCall,
} from "../../../src/domain/write/bulk-update.js";

describe("planBulkUpdate with Fields", () => {
  it("plans the Fields set on every Book, with no tag operation, a bare year pinned to its first day (#278)", () => {
    const fields = { publisher: "O'Reilly", series: "Head First", rating: 4, pubdate: "2020" };
    expect(planBulkUpdate({ ids: [1, 2], fields })).toEqual({
      ok: true,
      value: {
        ids: [1, 2],
        change: { renameTags: [], addTags: [], removeTags: [], fields: { ...fields, pubdate: "2020-01-01" } },
      },
    });
  });

  it("plans tags as the whole list of each Book, tidied as added tags are", () => {
    expect(planBulkUpdate({ ids: [1], fields: { tags: ["a", " a ", "", "B"] } })).toEqual({
      ok: true,
      value: { ids: [1], change: { renameTags: [], addTags: [], removeTags: [], replaceTags: ["a", "B"] } },
    });
  });

  it("plans an empty tags as a change that clears every tag", () => {
    expect(planBulkUpdate({ ids: [1], fields: { tags: [] } })).toMatchObject({
      ok: true,
      value: { change: { replaceTags: [] } },
    });
  });

  it.each<[string, BulkUpdateCall, object]>([
    ["title (example 2)", { ids: [1], fields: { title: "X" } }, { reason: "single_book_fields", fields: ["title"] }],
    [
      "identifiers and series_index",
      { ids: [1], fields: { identifiers: { isbn: "9780132350884" }, seriesIndex: 2, publisher: "P" } },
      { reason: "single_book_fields", fields: ["series_index", "identifiers"] },
    ],
    [
      "tags with add_tags (example 3)",
      { ids: [1], addTags: ["b"], fields: { tags: ["a"] } },
      { reason: "tags_with_tag_operations" },
    ],
    [
      "tags with remove_tags",
      { ids: [1], removeTags: ["b"], fields: { tags: ["a"] } },
      { reason: "tags_with_tag_operations" },
    ],
    [
      "tags with rename_tags",
      { ids: [1], renameTags: [{ from: "x", to: "y" }], fields: { tags: [] } },
      { reason: "tags_with_tag_operations" },
    ],
    [
      "a comma inside a tag of tags",
      { ids: [1], fields: { tags: ["a,b"] } },
      { reason: "comma_in_tag", tags: ["a,b"] },
    ],
    ["Fields that are all left out", { ids: [1], fields: { publisher: undefined } }, { reason: "no_change" }],
  ])("refuses %s with invalid_input", (_, call, error) => {
    expect(planBulkUpdate(call)).toEqual({ ok: false, error: { code: "invalid_input", ...error } });
  });

  it("checks the Selection before the Fields", () => {
    expect(planBulkUpdate({ fields: { title: "X" } })).toMatchObject({ error: { reason: "selection_none" } });
  });
});

describe("describeBulkUpdateInvalid with Fields", () => {
  it("steers title and identifiers to calibre_update_book, by their wire names", () => {
    const text = describeBulkUpdateInvalid({
      code: "invalid_input",
      reason: "single_book_fields",
      fields: ["title", "identifiers"],
    });
    expect([text.includes("title, identifiers"), text.includes("calibre_update_book ")]).toEqual([true, true]);
  });

  it("says tags replaces the whole list and cannot go with a tag operation", () => {
    const text = describeBulkUpdateInvalid({ code: "invalid_input", reason: "tags_with_tag_operations" });
    expect(["tags", "add_tags", "whole"].every((word) => text.includes(word))).toBe(true);
  });

  it("names Fields as a way to change something when the call changes nothing", () => {
    expect(describeBulkUpdateInvalid({ code: "invalid_input", reason: "no_change" })).toContain("publisher");
  });
});

describe("canonicalChange with Fields", () => {
  const tagsOnly = { renameTags: [], addTags: [], removeTags: [] };

  it("differs for two values of one Field, so a Confirmation cannot apply another value", () => {
    expect(canonicalChange({ ...tagsOnly, fields: { publisher: "A" } })).not.toBe(
      canonicalChange({ ...tagsOnly, fields: { publisher: "B" } }),
    );
  });

  it("is the same for the same Fields named in another order", () => {
    expect(canonicalChange({ ...tagsOnly, fields: { publisher: "A", rating: 3 } })).toBe(
      canonicalChange({ ...tagsOnly, fields: { rating: 3, publisher: "A" } }),
    );
  });

  it("tells a tags replace from no tag change", () => {
    expect(canonicalChange({ ...tagsOnly, replaceTags: [] })).not.toBe(canonicalChange(tagsOnly));
  });

  it("is the same for custom columns named in another order", () => {
    expect(canonicalChange({ ...tagsOnly, fields: { customFields: { "#a": 1, "#b": "x" } } })).toBe(
      canonicalChange({ ...tagsOnly, fields: { customFields: { "#b": "x", "#a": 1 } } }),
    );
  });
});

// From the #246 Spec review: an empty custom_fields names no Field, so the call changes nothing.
describe("planBulkUpdate with an empty custom_fields", () => {
  it("refuses it as no_change, like a call with no Field", () => {
    expect(planBulkUpdate({ ids: [1], fields: { customFields: {} } })).toEqual({
      ok: false,
      error: { code: "invalid_input", reason: "no_change" },
    });
  });
});

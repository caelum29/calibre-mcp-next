// Domain seam (#243): the checks a calibre_update_books call passes before anything is read or
// written. Each refusal is invalid_input with a reason the model can act on: the Selection named
// both ways or neither (old #214), over the cap, no change, a tag in both lists, a comma in a tag.
import { describe, expect, it } from "vitest";
import {
  canonicalChange,
  describeBulkUpdateInvalid,
  exactTagQuery,
  MAX_BOOK_IDS,
  planBulkUpdate,
} from "../../../src/domain/write/bulk-update.js";
import type { BulkUpdateInvalid } from "../../../src/domain/write/bulk-update.js";

const ids = (n: number) => Array.from({ length: n }, (_, i) => i + 1);

describe("planBulkUpdate", () => {
  it("plans add and remove on the Books named by id, each id and tag once", () => {
    expect(
      planBulkUpdate({ ids: [12, 15, 12, 40], addTags: ["to-check", " to-check "], removeTags: ["unread"] }),
    ).toEqual({
      ok: true,
      value: { ids: [12, 15, 40], change: { renameTags: [], addTags: ["to-check"], removeTags: ["unread"] } },
    });
  });

  it.each<[string, Parameters<typeof planBulkUpdate>[0], object]>([
    ["book_ids and query both", { ids: [1], query: "tags:Python", addTags: ["a"] }, { reason: "selection_both" }],
    ["neither book_ids nor query", { addTags: ["a"] }, { reason: "selection_none" }],
    ["an empty book_ids", { ids: [], addTags: ["a"] }, { reason: "selection_none" }],
    [
      "more ids than the cap",
      { ids: ids(MAX_BOOK_IDS + 1), addTags: ["a"] },
      { reason: "too_many_books", count: 51, max: 50 },
    ],
    ["no change", { ids: [1] }, { reason: "no_change" }],
    ["only blank tags", { ids: [1], addTags: [" "], removeTags: [""] }, { reason: "no_change" }],
    [
      "one tag in both lists, in another case",
      { ids: [1], addTags: ["Python"], removeTags: ["python"] },
      { reason: "tag_in_two_operations", tags: ["Python"] },
    ],
    [
      "a comma inside a tag",
      { ids: [1], addTags: ["a,b"], removeTags: ["c, d"] },
      { reason: "comma_in_tag", tags: ["a,b", "c, d"] },
    ],
  ])("refuses %s with invalid_input", (_, call, error) => {
    expect(planBulkUpdate(call)).toEqual({ ok: false, error: { code: "invalid_input", ...error } });
  });

  it("plans the change on the Books a query names, the query trimmed (#244)", () => {
    expect(planBulkUpdate({ query: '  tags:"=python"  ', addTags: ["to-check"] })).toEqual({
      ok: true,
      value: { query: 'tags:"=python"', change: { renameTags: [], addTags: ["to-check"], removeTags: [] } },
    });
  });

  it("takes exactly the cap", () => {
    expect(planBulkUpdate({ ids: ids(MAX_BOOK_IDS), addTags: ["a"] }).ok).toBe(true);
  });
});

describe("describeBulkUpdateInvalid", () => {
  it("names both book_ids and query when the call gives both", () => {
    const text = describeBulkUpdateInvalid({ code: "invalid_input", reason: "selection_both" });
    expect([text.includes("book_ids"), text.includes("query")]).toEqual([true, true]);
  });

  it("steers a call over the cap to split its book_ids", () => {
    expect(
      describeBulkUpdateInvalid({ code: "invalid_input", reason: "too_many_books", count: 51, max: 50 }),
    ).toContain("51 book_ids, over the 50");
  });

  it("names the tags that hold a comma", () => {
    expect(describeBulkUpdateInvalid({ code: "invalid_input", reason: "comma_in_tag", tags: ["a,b"] })).toContain(
      '"a,b"',
    );
  });
});

describe("canonicalChange", () => {
  it("is the same for the same tags in another order", () => {
    expect(canonicalChange({ renameTags: [], addTags: ["b", "a"], removeTags: ["y", "x"] })).toBe(
      canonicalChange({ renameTags: [], addTags: ["a", "b"], removeTags: ["x", "y"] }),
    );
  });

  it("tells an added tag from a removed one, and one spelling from another", () => {
    const forms = [
      canonicalChange({ renameTags: [], addTags: ["a"], removeTags: [] }),
      canonicalChange({ renameTags: [], addTags: [], removeTags: ["a"] }),
      canonicalChange({ renameTags: [], addTags: ["A"], removeTags: [] }),
    ];
    expect(new Set(forms).size).toBe(3);
  });
});

describe("exactTagQuery", () => {
  it("is Calibre's exact tag match, with quotes and backslashes escaped", () => {
    expect([exactTagQuery("python"), exactTagQuery(String.raw`a"b\c`)]).toEqual([
      'tags:"=python"',
      String.raw`tags:"=a\"b\\c"`,
    ]);
  });
});

// Added after the #243 mutation run: every refusal's text, and a blank query that names nothing.
describe("planBulkUpdate and describeBulkUpdateInvalid, after the mutation run", () => {
  it("takes a blank query beside book_ids as no query", () => {
    expect(planBulkUpdate({ ids: [1], query: "  ", addTags: ["a"] }).ok).toBe(true);
  });

  it.each<[BulkUpdateInvalid, string]>([
    [{ code: "invalid_input", reason: "selection_both" }, "The call names Books both by book_ids and by query."],
    [
      { code: "invalid_input", reason: "selection_none" },
      "The call names no Books. Pass book_ids, as calibre_find_books gives them, or a Calibre query.",
    ],
    [
      { code: "invalid_input", reason: "too_many_matches", count: 501, max: 500 },
      "The query finds 501 Books, over the 500 one call may change. Narrow the query, or split it into calls of up to 50 book_ids from calibre_find_books pages.",
    ],
    [
      { code: "invalid_input", reason: "no_change" },
      "The call changes nothing. Pass the tags to add in add_tags, the tags to drop in remove_tags, the tags to rename in rename_tags, or a Field to set, such as publisher or series.",
    ],
    [
      { code: "invalid_input", reason: "comma_in_tag", tags: ["a,b", "c,d"] },
      '"a,b" as "a;b", "c,d" as "c;d". Pass each tag as its own entry.',
    ],
    [
      { code: "invalid_input", reason: "tag_in_two_operations", tags: ["x", "y"] },
      'These tags are named twice across add_tags, remove_tags and rename_tags: "x", "y".',
    ],
  ])("describes %o", (error, text) => {
    expect(describeBulkUpdateInvalid(error)).toContain(text);
  });
});

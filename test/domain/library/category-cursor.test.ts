// The Cursor of calibre_list_category_items (#182): it gives back the position it was made from, and
// refuses every token this server did not issue as it is.
import { describe, expect, it } from "vitest";
import {
  decodeCategoryCursor,
  encodeCategoryCursor,
  type CategoryItemsPosition,
} from "../../../src/domain/library/category-cursor.js";
import { toBase64Url } from "../../../src/domain/kernel/base64url.js";
import type { JsonObject } from "../../../src/domain/kernel/json.js";

/** A token of the current shape holding `fields` over a valid one. */
const token = (fields: JsonObject): string =>
  toBase64Url(
    JSON.stringify({ k: "calibre_list_category_items", l: "My_Books", c: "tags", s: "name", o: 0, ...fields }),
  );

/** What a decoder gives for a token it did not issue as it is. */
const UNREADABLE = { code: "invalid_cursor", reason: "unreadable" } as const;

describe("the Category items cursor", () => {
  it.each<CategoryItemsPosition>([
    { libraryId: "My_Books", category: "tags", sort: "count", offset: 50 },
    { libraryId: "Work", category: "#shelf", sort: "rating", offset: 0 },
    { libraryId: "", category: "authors", sort: "name", offset: 3 },
  ])("gives back the position it was made from: %o", (position) => {
    expect(decodeCategoryCursor(encodeCategoryCursor(position))).toEqual(position);
  });

  it("accepts a token it made, field by field", () => {
    expect(decodeCategoryCursor(token({ o: 7 }))).toEqual({
      libraryId: "My_Books",
      category: "tags",
      sort: "name",
      offset: 7,
    });
  });

  it.each<[string, string]>([
    ["not base64url JSON", "%%%"],
    ["JSON that is not an object", toBase64Url("[1]")],
    ["null", toBase64Url("null")],
    ["a token issued before #389, with a version and no kind", token({ v: 1, k: "category_items" })],
    ["a kind no tool has", token({ k: "annotations" })],
    ["a Library that is not a string", token({ l: 3 })],
    ["a Category that is not a string", token({ c: null })],
    ["an unknown sort", token({ s: "popularity" })],
    ["a negative offset", token({ o: -1 })],
    ["an offset that is not an integer", token({ o: 1.5 })],
    ["an offset that is a string", token({ o: "5" })],
  ])("refuses %s", (_title, given) => {
    expect(decodeCategoryCursor(given)).toEqual(UNREADABLE);
  });
});

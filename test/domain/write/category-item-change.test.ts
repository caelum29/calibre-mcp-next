// Domain seam (#240): what a calibre_rename_category_item or calibre_remove_category_item call is
// checked for before any request, which Fields take it (ADR-0037), and the canonical form its
// Confirmation binds.
import { describe, expect, it } from "vitest";
import type { CustomField } from "../../../src/domain/book/book.js";
import { canonicalItemChange, planItemChange, supportedField } from "../../../src/domain/write/category-item-change.js";

const shelf: CustomField = { key: "#shelf", name: "Shelf", datatype: "text", value: null };
const genre: CustomField = { key: "#genre", name: "Genre", datatype: "text", value: [], separator: "," };
const editors: CustomField = { key: "#editors", name: "Editors", datatype: "text", value: [], separator: "&" };
const saga: CustomField = { key: "#saga", name: "Saga", datatype: "series", value: null };
const status: CustomField = { key: "#status", name: "Status", datatype: "enumeration", value: null };
const pages: CustomField = { key: "#pages", name: "Pages", datatype: "int", value: null };
const columns = [shelf, genre, editors, saga, status, pages];

const refused = (error: object) => ({ ok: false, error: { code: "invalid_input", ...error } });

describe("planItemChange", () => {
  it("trims the names and the query, and reads the Field's name in any case", () => {
    expect(
      planItemChange({ action: "rename", field: " Tags ", item: " Fiction ", newName: " Novel ", query: " id:7 " }),
    ).toEqual({
      ok: true,
      value: { action: "rename", field: "tags", item: "Fiction", newName: "Novel", query: "id:7" },
    });
  });

  it("reads a blank query as none", () => {
    expect(planItemChange({ action: "remove", field: "tags", item: "Textbook", query: "  " })).toEqual({
      ok: true,
      value: { action: "remove", field: "tags", item: "Textbook" },
    });
  });

  it("refuses an empty item and an empty new name", () => {
    expect(planItemChange({ action: "remove", field: "tags", item: " " })).toEqual(refused({ reason: "empty_item" }));
    expect(planItemChange({ action: "rename", field: "tags", item: "Fiction", newName: " " })).toEqual(
      refused({ reason: "empty_new_name" }),
    );
  });
});

describe("supportedField", () => {
  it.each(["tags", "series", "publisher"])("takes %s, whatever columns the Library has", (field) => {
    expect(supportedField({ action: "remove", field, item: "x" }, [])).toEqual({ ok: true, value: field });
  });

  it.each(["#shelf", "#genre", "#saga"])("takes the text or series custom column %s", (field) => {
    expect(supportedField({ action: "remove", field, item: "x" }, columns)).toEqual({ ok: true, value: field });
  });

  it.each(["authors", "rating", "shelf", "#status", "#pages", "#none"])(
    "refuses %s, naming the Fields the Library supports",
    (field) => {
      expect(supportedField({ action: "remove", field, item: "x" }, columns)).toEqual(
        refused({
          reason: "unsupported_field",
          field,
          supported: ["tags", "series", "publisher", "#shelf", "#genre", "#editors", "#saga"],
        }),
      );
    },
  );

  it.each([
    ["tags", "Novel, English", ","],
    ["#genre", "Novel, English", ","],
    ["#editors", "Ann & Bob", "&"],
  ])(
    "refuses a new name in %s that holds its separator, as splitting an item is not offered",
    (field, newName, separator) => {
      expect(supportedField({ action: "rename", field, item: "x", newName }, columns)).toEqual(
        refused({ reason: "separator_in_new_name", field, newName, separator }),
      );
    },
  );

  it.each([
    ["publisher", "Smith, Elder & Co."],
    ["series", "Holmes, Sherlock"],
    ["#shelf", "Crime, old"],
    ["#genre", "Arts & Crafts"],
    ["publisher", "undefined"],
  ])("takes a new name in %s with a comma or & that does not separate its values", (field, newName) => {
    expect(supportedField({ action: "rename", field, item: "x", newName }, columns)).toEqual({
      ok: true,
      value: field,
    });
  });
});

describe("canonicalItemChange", () => {
  const base = { action: "rename", field: "tags", item: "Fiction", newName: "Novel", query: "id:7" } as const;

  it("differs when the Field, item, new name or query does", () => {
    const changes = [
      base,
      { ...base, field: "series" },
      { ...base, item: "fiction" },
      { ...base, newName: "novel" },
      { ...base, query: "id:8" },
      { action: "rename", field: "tags", item: "Fiction", newName: "Novel" } as const,
    ];
    expect(new Set(changes.map((change) => canonicalItemChange(change))).size).toBe(changes.length);
  });

  it("is the same whatever the order of the keys", () => {
    const { query, ...rest } = base;
    expect(canonicalItemChange({ query, ...rest })).toBe(canonicalItemChange(base));
  });
});

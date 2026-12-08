// The field metadata of /interface-data/init (#399): which entries the parser reads as Custom
// columns, which it skips, and which bodies it refuses (the adapter turns those into bad_response).
import { describe, expect, it } from "vitest";
import { parseCustomColumns, parseSearchTerms } from "../../../src/adapters/content-server/field-metadata-json.js";

const progress = { is_custom: true, datatype: "int", name: "Progress", display: { description: "Pages read" } };

describe("parseCustomColumns", () => {
  it("reads a custom entry and skips a built-in Field", () => {
    const fieldMetadata = { title: { is_custom: false, datatype: "text", name: "Title" }, "#progress": progress };
    expect(parseCustomColumns({ field_metadata: fieldMetadata })).toEqual([
      { key: "#progress", datatype: "int", name: "Progress", description: "Pages read" },
    ]);
  });

  it.each([
    ["an entry that is no object", null],
    ["an entry that is a list", [progress]],
    ["a custom entry with no datatype", { ...progress, datatype: 4 }],
    ["a custom entry with no heading", { ...progress, name: null }],
  ])("skips %s", (_, entry) => {
    expect(parseCustomColumns({ field_metadata: { "#odd": entry, "#progress": progress } })).toEqual([
      { key: "#progress", datatype: "int", name: "Progress", description: "Pages read" },
    ]);
  });

  it.each([
    ["no display", { is_custom: true, datatype: "text", name: "Shelf" }],
    ["a null display", { is_custom: true, datatype: "text", name: "Shelf", display: null }],
    ["an empty Description", { is_custom: true, datatype: "text", name: "Shelf", display: { description: "" } }],
    [
      "a Description that is no text",
      { is_custom: true, datatype: "text", name: "Shelf", display: { description: 7 } },
    ],
  ])("gives no description for %s", (_, entry) => {
    expect(parseCustomColumns({ field_metadata: { "#shelf": entry } })).toEqual([
      { key: "#shelf", datatype: "text", name: "Shelf" },
    ]);
  });

  it.each([[{}], [{ field_metadata: null }], [{ field_metadata: [progress] }], [null], [["field_metadata"]]])(
    "refuses a body it cannot read: %j",
    (json) => {
      expect(parseCustomColumns(json)).toBeUndefined();
    },
  );
});

describe("parseSearchTerms (#464)", () => {
  it("gives every term of every entry that is text, and none for an entry without a list of them", () => {
    const fieldMetadata = {
      authors: { search_terms: ["authors", "author", 7] },
      news: { search_terms: [] },
      odd: { search_terms: "odd" },
      bare: {},
      broken: null,
    };
    expect(parseSearchTerms({ field_metadata: fieldMetadata })).toEqual(["authors", "author"]);
  });

  it("refuses a body without field metadata", () => {
    expect(parseSearchTerms({})).toBeUndefined();
  });
});

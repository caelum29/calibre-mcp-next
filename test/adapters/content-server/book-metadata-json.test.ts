// The Data files of /interface-data/book-metadata (#183): how the parser names them and which bodies
// it refuses (the adapter turns those into bad_response). The recorded ones are in the contract.
import { describe, expect, it } from "vitest";
import { parseDataFiles } from "../../../src/adapters/content-server/book-metadata-json.js";

const errata = { size: 111, mtime_ns: 1_796_587_083_861_657_900 };

describe("parseDataFiles", () => {
  it("names a Data file by its path inside the data folder, a subfolder kept", () => {
    const json = { data_files: { "data/errata.txt": errata, "data/code/src.zip": { size: 2048 } } };
    expect(parseDataFiles(json)).toEqual([
      { name: "errata.txt", size: 111 },
      { name: "code/src.zip", size: 2048 },
    ]);
  });

  it("keeps a path Calibre gives outside the data folder as it is", () => {
    expect(parseDataFiles({ data_files: { "notes.txt": errata } })).toEqual([{ name: "notes.txt", size: 111 }]);
  });

  it("reads a Book without data_files as one without Data files", () => {
    expect(parseDataFiles({ id: 8, title: "Pride and Prejudice" })).toEqual([]);
  });

  it.each([
    ["a list in place of the Book", [{ data_files: {} }]],
    ["no object at all", null],
    ["a string", "Pride and Prejudice"],
    ["data_files as a list", { data_files: [["data/errata.txt", errata]] }],
    ["data_files as an empty list", { data_files: [] }],
    ["data_files as null", { data_files: null }],
    ["a Data file without a size", { data_files: { "data/errata.txt": { mtime_ns: 1 } } }],
    ["a Data file that is no object", { data_files: { "data/errata.txt": 111 } }],
  ])("refuses %s", (_, json) => {
    expect(parseDataFiles(json)).toBeUndefined();
  });
});

// The texts of the five states an Index can be in, each with its one next step (#993).
import { describe, expect, it } from "vitest";
import { describeIndexError } from "../../../src/domain/index-file/index-error-text.js";

const BUILD = 'node "/srv/next/dist/main.js" index build';
const FILE = "/data/library-indexes/Books-0123456789ab.sqlite";

describe("describeIndexError", () => {
  it("says how to build an Index that is not there", () => {
    expect(describeIndexError({ code: "index_missing", libraryId: "Books" }, BUILD)).toBe(
      [
        'No Index is built for the Library "Books".',
        "For a few Books call calibre_refresh_index; for a whole Library run in a terminal:",
        `  ${BUILD}`,
      ].join("\n"),
    );
  });

  it("names both sides of a mismatch, and the three files to delete", () => {
    const error = { code: "index_incompatible", file: FILE, what: "schema", found: "1", expected: "2" } as const;
    expect(describeIndexError(error, BUILD)).toBe(
      [
        `The Index ${FILE} is of another schema: 1, not 2.`,
        `Delete it, with ${FILE}-wal and ${FILE}-shm if they are there, then run in a terminal:`,
        `  ${BUILD}`,
      ].join("\n"),
    );
  });

  it("gives the reason of a damaged file, and the same way out", () => {
    const error = { code: "index_damaged", file: FILE, reason: "file is not a database" } as const;
    expect(describeIndexError(error, BUILD)).toBe(
      [
        `${FILE} is not a readable Index: file is not a database.`,
        `Delete it, with ${FILE}-wal and ${FILE}-shm if they are there, then run in a terminal:`,
        `  ${BUILD}`,
      ].join("\n"),
    );
  });

  it("asks to try a locked file again", () => {
    expect(describeIndexError({ code: "index_busy", file: FILE }, BUILD)).toBe(
      `Another process has the Index ${FILE} locked.\nTry again in a few seconds.`,
    );
  });

  it("says who writes, since when and how far it is", () => {
    const writer = {
      holder: "index build (process 4312)",
      since: Date.UTC(2027, 0, 2, 17, 20, 56),
      booksDone: 120,
      booksTotal: 431,
    };
    expect(describeIndexError({ code: "index_busy", file: FILE, writer }, BUILD)).toBe(
      [
        `Another run writes into the Index ${FILE}: index build (process 4312), since 2027-01-02T17:20:56Z, 120 of 431 Books done.`,
        "Searches work meanwhile. Try again when it is done.",
      ].join("\n"),
    );
  });

  it("names the folder that is full", () => {
    expect(describeIndexError({ code: "disk_full", folder: "/data/library-indexes" }, BUILD)).toBe(
      [
        "The disk is full: /data/library-indexes takes no more. The Index is whole and keeps every finished Book.",
        "Free some space there, then run it again.",
      ].join("\n"),
    );
  });
});

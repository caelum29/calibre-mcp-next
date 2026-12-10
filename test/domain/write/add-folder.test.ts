// The rules of folder mode (#571, ADR-0047): which names are ebook files to add and why the others
// are skipped, the path order, the folder/paths choice and the 20-file limit, and the text of a
// folder's refusals and summary.
import { describe, expect, it } from "vitest";
import {
  addModeOf,
  byCodeUnits,
  describeFolderModeError,
  folderLines,
  folderTooLarge,
  inPathOrder,
  isFolderModeError,
  skipReasonOf,
  type FolderFile,
} from "../../../src/domain/write/add-folder.js";
import { formatAddBooks } from "../../../src/domain/write/add-books.js";

const file = (relativePath: string): FolderFile => ({ path: `/books/${relativePath}`, relativePath, size: 1 });

describe("skipReasonOf", () => {
  it.each(["a.pdf", "a.epub", "a.mobi", "a.azw", "a.azw3", "a.fb2", "a.djvu", "Dune.PDF", "my.book.epub"])(
    "takes %s",
    (name) => {
      expect(skipReasonOf(name, 10)).toBeUndefined();
    },
  );

  it.each([
    [".DS_Store", 10, "hidden"],
    [".dune.epub", 10, "hidden"],
    ["dune.pdf.part", 10, "partial"],
    ["dune.epub.crdownload", 10, "partial"],
    ["Dune.PDF.PART", 0, "partial"],
    ["notes.txt", 10, "not_ebook"],
    ["epub", 10, "not_ebook"],
    ["dune.cbz", 10, "not_ebook"],
    ["notes.txt", 0, "not_ebook"],
    ["dune.pdf", 0, "empty"],
  ] as const)("skips %s of %i bytes as %s", (name, size, reason) => {
    expect(skipReasonOf(name, size)).toBe(reason);
  });
});

describe("byCodeUnits", () => {
  it.each([
    ["a", "b", -1],
    ["b", "a", 1],
    ["a", "a", 0],
    ["B", "a", -1],
  ] as const)("compares %s with %s as %i", (a, b, order) => {
    expect(byCodeUnits(a, b)).toBe(order);
  });
});

describe("inPathOrder", () => {
  it("reverses a list given backwards", () => {
    const paths = inPathOrder(["e", "d", "c", "b", "a"].map((name) => file(`${name}.pdf`)));
    expect(paths.map((f) => f.relativePath)).toEqual(["a.pdf", "b.pdf", "c.pdf", "d.pdf", "e.pdf"]);
  });

  it("keeps equal paths and sorts the rest around them", () => {
    const paths = inPathOrder(["b", "a", "b", "c", "a"].map((name) => file(`${name}.pdf`)));
    expect(paths.map((f) => f.relativePath)).toEqual(["a.pdf", "a.pdf", "b.pdf", "b.pdf", "c.pdf"]);
  });

  it("orders by the relative path, code unit by code unit", () => {
    const paths = inPathOrder([
      file("the-lighthouse.epub"),
      file("b/a.pdf"),
      file("B.pdf"),
      file("the-lighthouse (1).epub"),
    ]);
    expect(paths.map((f) => f.relativePath)).toEqual([
      "B.pdf",
      "b/a.pdf",
      "the-lighthouse (1).epub",
      "the-lighthouse.epub",
    ]);
  });
});

describe("addModeOf", () => {
  it.each([
    [{ folder: "/books" }, { ok: true, value: { kind: "folder", folder: "/books" } }],
    [{ paths: ["/books/a.pdf"] }, { ok: true, value: { kind: "paths", paths: ["/books/a.pdf"] } }],
    [
      { folder: "/books", paths: [] },
      { ok: false, error: { code: "invalid_input", reason: "folder_and_paths" } },
    ],
    [{}, { ok: false, error: { code: "invalid_input", reason: "no_folder_or_paths" } }],
  ])("reads %j", (request, mode) => {
    expect(addModeOf(request)).toEqual(mode);
  });
});

/** A listing of `count` files. */
const listing = (count: number) => ({
  files: Array.from({ length: count }, (_, i) => file(`${i}.pdf`)),
  skipped: {},
});

describe("folderTooLarge", () => {
  it("lets 20 files through", () => {
    expect(folderTooLarge(listing(20))).toBeUndefined();
  });

  it("refuses 21, naming the count and the limit", () => {
    expect(folderTooLarge(listing(21))).toEqual({
      code: "invalid_input",
      reason: "folder_too_large",
      files: 21,
      limit: 20,
    });
  });
});

describe("isFolderModeError", () => {
  it.each([
    ["path_not_allowed", true],
    ["folder_unreadable", true],
    ["invalid_input", true],
    ["library_not_found", false],
    ["timeout", false],
  ])("tells %s apart", (code, folderMode) => {
    expect(isFolderModeError({ code })).toBe(folderMode);
  });
});

describe("describeFolderModeError", () => {
  it.each([
    [
      { code: "path_not_allowed", path: "/x", roots: [] },
      "The folder is outside the folders this server may add from: none are set. Ask the user for the folder's path as their computer shows it (a path inside a virtual machine or sandbox is not one), or to add it to CALIBRE_MCP_ADD_ROOTS.",
    ],
    [
      { code: "path_not_allowed", path: "/x", roots: ["/a", "/b"] },
      "The folder is outside the folders this server may add from: /a, /b. Ask the user for the folder's path as their computer shows it (a path inside a virtual machine or sandbox is not one), or to add it to CALIBRE_MCP_ADD_ROOTS.",
    ],
    [
      { code: "folder_unreadable", path: "/x", reason: "missing" },
      "No folder is at this path. Check the path with the user, then call again.",
    ],
    [
      { code: "folder_unreadable", path: "/x", reason: "not_a_folder" },
      "This path is a file, not a folder. Pass it in paths instead.",
    ],
    [
      { code: "folder_unreadable", path: "/x", reason: "denied" },
      "This server may not read the folder (no permission). Ask the user to allow it, or to move the files.",
    ],
    [{ code: "invalid_input", reason: "folder_and_paths" }, "Give either folder or paths, not both."],
    [
      { code: "invalid_input", reason: "no_folder_or_paths" },
      "Give the files to add: folder (one folder) or paths (a list of files).",
    ],
    [
      { code: "invalid_input", reason: "folder_too_large", files: 21, limit: 20 },
      "The folder holds 21 ebook files, and this server adds a folder of up to 20 for now: larger folders come with a Preview the user confirms. Pass a smaller sub-folder, or the paths in batches.",
    ],
  ] as const)("words %j", (error, message) => {
    expect(describeFolderModeError(error)).toBe(message);
  });
});

describe("folderLines", () => {
  it("says an empty folder holds no files", () => {
    expect(folderLines({ path: "/books/Empty", files: 0, skipped: {}, noText: 0 })).toEqual([
      "Folder /books/Empty holds no files (pdf, epub, mobi, azw, azw3, fb2, djvu). Skipped, not read: none.",
    ]);
  });

  it("says a folder holds no ebook files, with what it skipped", () => {
    expect(folderLines({ path: "/books/Text", files: 0, skipped: { not_ebook: 2 }, noText: 0 })).toEqual([
      "Folder /books/Text holds no ebook files (pdf, epub, mobi, azw, azw3, fb2, djvu). Skipped, not read: 2 not_ebook.",
    ]);
  });

  it("counts the files, the skipped entries in a fixed order, and one no_text PDF", () => {
    const skipped = { unreadable: 1, empty: 1, hidden: 3, link_out_of_root: 1, not_ebook: 1, partial: 2 };
    expect(folderLines({ path: "/books/Scans", files: 1, skipped, noText: 1 })).toEqual([
      "Folder /books/Scans: 1 ebook file; paths below are relative to it. Skipped, not read: 3 hidden, 2 partial, 1 not_ebook, 1 empty, 1 link_out_of_root, 1 unreadable.",
      "no_text: 1 added PDF gave no text on the first pages (a scan): added as they are, with no tag set. Propose a tag to the user if it helps.",
    ]);
  });

  it("adds no no_text line when every added PDF had text", () => {
    expect(folderLines({ path: "/s", files: 2, skipped: {}, noText: 0 })).toEqual([
      "Folder /s: 2 ebook files; paths below are relative to it. Skipped, not read: none.",
    ]);
  });

  it("counts several files and no_text PDFs", () => {
    expect(folderLines({ path: "/s", files: 4, skipped: {}, noText: 2 })).toEqual([
      "Folder /s: 4 ebook files; paths below are relative to it. Skipped, not read: none.",
      "no_text: 2 added PDFs gave no text on the first pages (a scan): added as they are, with no tag set. Propose a tag to the user if it helps.",
    ]);
  });
});

describe("formatAddBooks with a folder", () => {
  it("opens with the folder's lines and marks a no_text file", () => {
    const text = formatAddBooks(
      {
        libraryId: "test-library",
        files: [
          { outcome: "added", path: "scan.pdf", bookId: 3, title: "Scan", fixed: [], noText: true },
          { outcome: "added", path: "a.pdf", bookId: 4, title: "A", fixed: [], fixFailed: "timeout", noText: true },
        ],
        folder: { path: "/s", files: 2, skipped: {}, noText: 2 },
      },
      (t) => t,
    ).split("\n");

    expect(text.slice(0, 5)).toEqual([
      "Folder /s: 2 ebook files; paths below are relative to it. Skipped, not read: none.",
      "no_text: 2 added PDFs gave no text on the first pages (a scan): added as they are, with no tag set. Propose a tag to the user if it helps.",
      "Library test-library: 2 added, 0 duplicate, 0 refused, 0 unconfirmed, of 2 files.",
      "- scan.pdf: added as Book 3. no_text: its first pages gave no text (a scan).",
      "- a.pdf: added as Book 4; fixing its metadata failed [timeout], so it keeps what Calibre stored. no_text: its first pages gave no text (a scan).",
    ]);
  });
});

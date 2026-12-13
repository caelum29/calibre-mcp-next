// Domain seam (#574, ADR-0047): the Preview of a large folder as the model and the human read it: the
// sizes in units and bytes, each Format and sub-folder, the first paths, the in-band confirmation and
// its expiry, the form's question, the human's no, and a Confirmation the folder no longer matches.
// Added after the #574 mutation run, which left the texts unchecked beyond the use-case and tool tests.
import { describe, expect, it } from "vitest";
import {
  declinedLine,
  describeFolderConfirmationRefused,
  folderPreview,
  folderQuestion,
  previewLines,
  sizeText,
} from "../../../src/domain/write/add-preview.js";
import type { FolderFile } from "../../../src/domain/write/add-folder.js";

const file = (relativePath: string, size: number): FolderFile => ({
  path: `/books/Big/${relativePath}`,
  relativePath,
  size,
});

describe("sizeText", () => {
  it.each([
    [0, "0 bytes"],
    [1023, "1023 bytes"],
    [1024, "1.0 KB (1024 bytes)"],
    [1_572_864, "1.5 MB (1572864 bytes)"],
    [3_312_345_678, "3.1 GB (3312345678 bytes)"],
    [2 * 1024 ** 4, "2.0 TB (2199023255552 bytes)"],
  ])("writes %i bytes as %s", (bytes, text) => {
    expect(sizeText(bytes)).toBe(text);
  });
});

describe("the Preview of a folder", () => {
  const listing = {
    files: [file("Notes/one.pdf", 2048), file("intro.EPUB", 100), file("Notes/Deep/two.pdf", 1024)],
  };
  const preview = folderPreview(listing, { token: "t.sig", expiresAt: Date.parse("2026-12-13T21:00:00Z") });
  const summary = { path: "/books/Big", files: 3, skipped: { hidden: 2 }, noText: 0 };

  it("counts a file at any depth in its top sub-folder, and one in the folder itself in none", () => {
    expect([preview.subFolders, preview.formats]).toEqual([
      [{ path: "Notes", files: 2 }],
      [
        { format: "pdf", files: 2, bytes: 3072 },
        { format: "epub", files: 1, bytes: 100 },
      ],
    ]);
  });

  it("gives the model the counts, the paths and the confirmation to pass back", () => {
    expect(previewLines("test-library", { summary, preview })).toEqual([
      "This is a preview, nothing uploaded yet: the 3 ebook files, 3.1 KB (3172 bytes) in all, would be added to Library test-library.",
      "- pdf: 2 files, 3.0 KB (3072 bytes)",
      "- epub: 1 file, 100 bytes",
      "Sub-folders: Notes (2).",
      "First 3 of 3 paths:",
      "- Notes/one.pdf",
      "- intro.EPUB",
      "- Notes/Deep/two.pdf",
      "Each file is checked before its upload: a Book the Library already holds is not uploaded again (duplicate); how many that is shows only as the files are read.",
      'Show this to the user. Only after the user says yes, call calibre_add_books again with the same folder and confirmation "t.sig". It expires at 2026-12-13T21:00:00.000Z and is refused if the folder\'s files change first; every next_cursor after it carries it, so the user is asked once.',
    ]);
  });

  it("lists every sub-folder in path order, with its files", () => {
    const two = folderPreview(
      { files: [file("Alpha/a.pdf", 1), file("Beta/b.pdf", 1), file("Beta/c.pdf", 1)] },
      { token: "t.sig", expiresAt: 0 },
    );

    expect(previewLines("Work", { summary: { ...summary, files: 3 }, preview: two })).toContain(
      "Sub-folders: Alpha (1), Beta (2).",
    );
  });

  it("asks the human with the folder, its size, what it holds and what was skipped", () => {
    const flat = folderPreview({ files: [file("a.pdf", 10)] }, { token: "t.sig", expiresAt: 0 });

    expect(folderQuestion("Work", { summary: { ...summary, files: 1 }, preview: flat })).toBe(
      [
        "Add the 1 ebook files of folder /books/Big (10 bytes) to Library Work?",
        "- pdf: 1 file, 10 bytes",
        "First 1 of 1 paths:",
        "- a.pdf",
        "Skipped, not read: 2 hidden.",
        "Each file is checked before its upload: a Book the Library already holds is not uploaded again (duplicate); how many that is shows only as the files are read.",
      ].join("\n"),
    );
  });

  it("says the human declined and nothing was uploaded", () => {
    expect(declinedLine(summary)).toBe(
      "The user declined: nothing was uploaded from folder /books/Big. Do not call again unless the user asks.",
    );
  });
});

describe("a refused Confirmation of a folder", () => {
  it("names the counts and sizes then and now, and sends the model to the folder, not the cursor", () => {
    const refused = {
      code: "confirmation_invalid",
      reason: "folder_changed",
      previewed: { files: 21, bytes: 160 },
      now: { files: 22, bytes: 168 },
    } as const;

    expect(describeFolderConfirmationRefused(refused)).toBe(
      "The folder changed since the Preview: it held 21 ebook files of 160 bytes, and now holds 22 of 168 bytes. " +
        "Nothing was uploaded. Call calibre_add_books without confirmation for a new Preview, and show it to the user again. " +
        "Pass the folder, not the cursor: a cursor carries the old confirmation.",
    );
  });

  it("names the parameters another call differs in", () => {
    expect(describeFolderConfirmationRefused({ code: "confirmation_invalid", reason: "other_call" })).toMatch(
      /^The confirmation is for another folder, Library or allow_duplicate than this call names\./,
    );
  });
});

// What the ContentServer port promises of Annotations: one Book's, and a search of all of them (ADR-0046).
// Run by the main ContentServer contract.
import { expect, it } from "vitest";
import type { ContentServer } from "../../src/app/ports/content-server.js";
import type { CalibreWrites } from "./content-server.contract.js";
import { REFUSAL_REASON } from "./content-server-writes.contract.js";

/** The Annotations cases of the ContentServer contract. */
export function describeAnnotationsContract(makeServer: (writes?: CalibreWrites) => Promise<ContentServer>): void {
  // #180, from the #177 recordings: `get` lists one Book's Annotations newest first, both Formats.
  it("lists every Annotation of one Book, newest first, each in its own Format", async () => {
    const result = await (await makeServer()).annotations("test-library", { bookId: 8 });
    expect(result.ok && result.value.map((a) => [a.id, "format" in a && a.format])).toEqual([
      [10, "PDF"],
      [6, "EPUB"],
      [1, "EPUB"],
      [3, "EPUB"],
      [2, "EPUB"],
    ]);
  });

  it("gives a highlight its text, the human's note, chapter, timestamp and the desktop viewer", async () => {
    const result = await (await makeServer()).annotations("test-library", { bookId: 8 });
    expect(result.ok && result.value.find((a) => a.id === 2)).toEqual({
      id: 2,
      bookId: 8,
      bookTitle: "Pride and Prejudice",
      format: "EPUB",
      type: "highlight",
      text: "IT is a truth universally acknowledged, that a single man in possession of a good fortune must be in want of a wife.",
      note: "Irony: the narrator mocks this truth",
      chapter: ["Chapter I."],
      timestamp: "2026-12-05T09:58:34.803Z",
      madeBy: { reader: "desktop" },
    });
  });

  it("gives a bookmark its title as its text, no note and no chapter", async () => {
    const result = await (await makeServer()).annotations("test-library", { bookId: 8 });
    expect(result.ok && result.value.find((a) => a.id === 1)).toEqual({
      id: 1,
      bookId: 8,
      bookTitle: "Pride and Prejudice",
      format: "EPUB",
      type: "bookmark",
      text: "Netherfield ball",
      note: null,
      chapter: [],
      timestamp: "2026-12-05T10:00:08.529260+00:00",
      madeBy: { reader: "desktop" },
    });
  });

  it("gives a highlight without a note a null note, and names a web-reader user", async () => {
    const result = await (await makeServer()).annotations("test-library", { bookId: 8 });
    const found = result.ok ? result.value : [];
    expect([found.find((a) => a.id === 3), found.find((a) => a.id === 6)]).toMatchObject([
      { note: null, madeBy: { reader: "desktop" } },
      { note: "Irony again, from the browser", madeBy: { reader: "web", user: "reader" } },
    ]);
  });

  // Book 12: the viewer hung on this PDF, so one note is doubled and one highlight holds no text.
  it("keeps a highlight with empty text and a chapter path three levels deep", async () => {
    const result = await (await makeServer()).annotations("test-library", { bookId: 12 });
    expect(result.ok && result.value).toMatchObject([
      {
        id: 11,
        format: "PDF",
        note: "highlight, from the viewerhighlight, from the viewer",
        chapter: ["Introduction and Preliminaries", "Mathematical Statements", "Atomic and Molecular Statements"],
      },
      { id: 12, text: "", note: null },
    ]);
  });

  it("searches the highlighted text and notes of every Book, best first, with each Book's title", async () => {
    const result = await (await makeServer()).annotations("test-library", { query: "irony" });
    expect(result.ok && result.value.map((a) => [a.id, "bookTitle" in a && a.bookTitle])).toEqual([
      [6, "Pride and Prejudice"],
      [2, "Pride and Prejudice"],
    ]);
  });

  it("refuses an Annotation query Calibre cannot parse as invalid_query, with Calibre's reason", async () => {
    const result = await (await makeServer()).annotations("test-library", { query: '"irony' });
    expect(result).toMatchObject({
      ok: false,
      error: {
        code: "invalid_query",
        retryable: false,
        query: '"irony',
        reason: 'Failed to parse search query: "irony with error: unterminated string',
      },
    });
  });

  // `annotations` is not a `readonly` module: Calibre refuses it without write access, even to read.
  it("refuses Annotations as write_access_denied, with Calibre's reason, where Calibre refuses writes", async () => {
    const result = await (await makeServer("refused")).annotations("test-library", { query: "irony" });
    expect(result).toMatchObject({
      ok: false,
      error: { code: "write_access_denied", retryable: false, reason: REFUSAL_REASON },
    });
  });
}

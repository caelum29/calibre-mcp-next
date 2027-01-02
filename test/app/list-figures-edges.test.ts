// Use-case seam (#966): what listFigures answers when its two reads disagree or the second one fails, when a cursor
// outlives the Figure rules, and which Library a call that names none lists.
import { describe, expect, it } from "vitest";
import { createLibraryResolver } from "../../src/app/library-resolver.js";
import { listFigures, type ListFiguresRequest } from "../../src/app/list-figures.js";
import type { BookTextError } from "../../src/app/ports/book-text.js";
import type { FigureInventorySource } from "../../src/app/ports/figure-inventory.js";
import { encodeFigureCursor } from "../../src/domain/figures/figure-cursor.js";
import { err, ok } from "../../src/domain/kernel/result.js";
import { aLibrary } from "../fakes/builders.js";
import { FakeBookTextSource } from "../fakes/fake-book-text-source.js";
import { FakeContentServer } from "../fakes/fake-content-server.js";

const myBooks = aLibrary({ id: "My_Books", name: "My Books" });
const work = aLibrary({ id: "Work", name: "Work" });
const FINGERPRINT = "ab".repeat(32);
const FIGURES = [1, 2].map((n) => ({ index: n, page: n, label: `1.${n}`, caption: "A boat.", offset: n }));
const UNREACHABLE: BookTextError = { code: "unreachable", retryable: true, url: "http://127.0.0.1:8080" };

const inventory = { rulesVersion: 1, figures: FIGURES, uncaptioned: 0 };
const answering = (answer: Awaited<ReturnType<FigureInventorySource["figures"]>>): FigureInventorySource => ({
  figures: () => Promise.resolve(answer),
});
const found = answering(ok({ format: "pdf", textFingerprint: FINGERPRINT, inventory }));

function setup({ inventories = found, library }: { inventories?: FigureInventorySource; library?: string } = {}) {
  const server = new FakeContentServer({ info: { libraries: [myBooks, work], defaultLibraryId: myBooks.id } });
  const pdf = { pdf: "A text about boats." };
  const texts = new FakeBookTextSource({ "My_Books/1": pdf, "Work/1": pdf });
  const libraries = createLibraryResolver({ server, settings: library === undefined ? {} : { library } });
  const list = (request: Partial<ListFiguresRequest> = {}) =>
    listFigures({ libraries, texts, inventories }, { id: 1, limit: 30, ...request });
  return { texts, list };
}

const cursorAt = (next: number): string =>
  encodeFigureCursor({
    libraryId: "My_Books",
    bookId: 1,
    format: "pdf",
    range: {},
    textFingerprint: FINGERPRINT,
    next,
  });

describe("listFigures, edges", () => {
  it("passes on why the Book text could not be read after its Figures were", async () => {
    const { texts, list } = setup();
    texts.failWith(UNREACHABLE);
    expect(await list()).toEqual(err({ ...UNREACHABLE, libraryId: "My_Books" }));
  });

  it("passes on a failed read of a call with a cursor as it is, which is no changed text", async () => {
    const { list } = setup({ inventories: answering(err(UNREACHABLE)) });
    expect(await list({ cursor: cursorAt(1) })).toEqual(err({ ...UNREACHABLE, libraryId: "My_Books" }));
  });

  it("says that a Format without an inventory has no Figures to list", async () => {
    const { list } = setup({
      inventories: answering(ok({ format: "pdf", textFingerprint: FINGERPRINT, inventory: undefined })),
    });
    expect(await list()).toEqual(err({ code: "format_not_found", reason: "format_without_figures", format: "pdf" }));
  });

  it("refuses a cursor past the Figures that newer rules find in the same text", async () => {
    const { list } = setup();
    expect(await list({ cursor: cursorAt(1) })).toMatchObject({ ok: true, value: { first: 2, nextCursor: null } });
    expect(await list({ cursor: cursorAt(2) })).toEqual(err({ code: "invalid_cursor", reason: "text_changed" }));
  });

  it("lists in the Library the setting names when the call names none", async () => {
    const { list } = setup({ library: "Work" });
    expect(await list()).toMatchObject({ ok: true, value: { libraryId: "Work" } });
  });
});

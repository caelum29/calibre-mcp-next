// Use-case seam (#967), the edges of calibre_get_figures: what stops a whole call and what costs one image, the limit
// of its download, and names that two images would share.
import { describe, expect, it } from "vitest";
import { getFigures, type GetFiguresPorts, type GetFiguresRequest } from "../../src/app/get-figures.js";
import { createLibraryResolver } from "../../src/app/library-resolver.js";
import type { PdfImageReader } from "../../src/app/ports/converters.js";
import type { ExtractionError } from "../../src/domain/book-text/extraction-error.js";
import { BOOK_TEXT_DOWNLOAD_MS } from "../../src/domain/content-server/download-total.js";
import type { Figure } from "../../src/domain/figures/book-figures.js";
import { err } from "../../src/domain/kernel/result.js";
import { aBook, aLibrary } from "../fakes/builders.js";
import { FakeBookTextSource } from "../fakes/fake-book-text-source.js";
import { FakeContentServer, formatFileKey } from "../fakes/fake-content-server.js";
import { FakeFigureInventorySource } from "../fakes/fake-figure-inventory-source.js";
import { FakeImageConverter } from "../fakes/fake-image-converter.js";
import { FakePdfImageReader } from "../fakes/fake-pdf-image-reader.js";
import { ManualClock } from "../fakes/manual-clock.js";

const shelf = aLibrary({ id: "My_Books" });
const raster = { image: 0, width: 900, height: 600 };
const plate = (index: number, label = "1"): Figure => ({ index, page: 1, label, caption: `Plate ${index}.`, raster });
const DRAWING: Figure = { index: 0, page: 1, label: "1", caption: "A drawing." };

/** Book 1 with these Figures, and Book 2, whose file is gone. */
function setup(figures: Figure[] = [plate(0)], overrides: Partial<GetFiguresPorts> = {}) {
  const server = new FakeContentServer({
    info: { libraries: [shelf], defaultLibraryId: shelf.id },
    books: { [shelf.id]: [aBook({ id: 1, formats: ["PDF"] }), aBook({ id: 2, formats: ["PDF"] })] },
    files: { [formatFileKey(shelf.id, 1, "PDF")]: new TextEncoder().encode("%PDF") },
    missingFiles: [formatFileKey(shelf.id, 2, "PDF")],
  });
  const texts = new FakeBookTextSource({ "My_Books/1": { pdf: "Text." } });
  const inventories = new FakeFigureInventorySource(texts, { "My_Books/1": { figures } });
  const pdfs = new FakePdfImageReader({ pageCount: 3 });
  const converter = new FakeImageConverter();
  const clock = new ManualClock();
  const libraries = createLibraryResolver({ server });
  const ports = { libraries, texts, inventories, server, pdfs, converter, clock, ...overrides };
  const get = (named: GetFiguresRequest["named"], rest: Partial<GetFiguresRequest> = {}) =>
    getFigures(ports, { detail: "standard", named, ...rest });
  return { get, server, texts, pdfs, clock };
}

const byLabel = (...labels: string[]) => ({ by: "labels", id: 1, labels }) as const;
const byPage = (...pages: number[]) => ({ by: "pages", id: 1, pages }) as const;
const BROKEN = { code: "extraction_failed", retryable: false, format: "pdf", detail: "broken" } as const;
const ABORTED = { code: "conversion_aborted", retryable: true, format: "pdf" } as const;
const UNAVAILABLE = { code: "image_conversion_unavailable", retryable: false } as const;

describe("getFigures, the names of its images", () => {
  it("numbers the Figures that would share a name", async () => {
    const found = await setup([plate(0), plate(1), plate(2)]).get(byLabel("1"));
    expect(found.ok && found.value.figures.map(({ name }) => name)).toEqual([
      "Figure 1, Book 1, PDF page 1",
      "Figure 1, Book 1, PDF page 1 (2)",
      "Figure 1, Book 1, PDF page 1 (3)",
    ]);
  });
});

const word = (text: string, x0: number, y0: number) => ({ x0, y0, x1: x0 + 30, y1: y0 + 10, text });

describe("getFigures, the part of a page it cuts", () => {
  it("does not start at a mention of a Figure of another page", async () => {
    const mention = [word("Figure", 60, 200), word("2", 100, 200), word("shows", 140, 200)];
    const caption = [word("Figure", 60, 500), word("1", 100, 500), word("Masts", 140, 500)];
    const pdfs = new FakePdfImageReader({ words: { 1: [...mention, ...caption] } });
    await setup([DRAWING, { ...DRAWING, index: 1, page: 2, label: "2" }], { pdfs }).get(byLabel("1"));
    expect(pdfs.drawn.map(({ view }) => view)).toMatchObject([{ kind: "crop", top: 0, bottom: 513 }]);
  });
});

describe("getFigures, an image that does not fit", () => {
  it("is not made again at a side it is within already", async () => {
    const converter = new FakeImageConverter(() => 2_000_000);
    await setup([plate(0)], { converter }).get(byLabel("1"));
    // the raster is 300 pixels
    expect(converter.sides).toEqual([1024]);
  });
});

describe("getFigures, what it is asked with", () => {
  it.each(["PDF", " "])("takes the Format %j as the PDF", async (format) => {
    expect((await setup().get(byPage(1), { format })).ok).toBe(true);
  });

  it("finds page 1", async () => {
    expect(await setup().get(byPage(1))).toMatchObject({ ok: true, value: { notFound: [], figures: [{}] } });
  });

  it.each([" 1 ", "1.:"])("matches the label %j without its blanks and last signs", async (label) => {
    expect(await setup().get(byLabel(label))).toMatchObject({ ok: true, value: { notFound: [] } });
  });
});

describe("getFigures, what ends a call", () => {
  it("is a Library no handle can name any more", async () => {
    const named = { by: "handles", handles: ["Gone/1/pdf/0/ab12"] } as const;
    expect(await setup().get(named)).toMatchObject({ ok: false, error: { code: "library_not_found" } });
  });

  it("is a Book of a handle whose text cannot be read", async () => {
    const { get, texts } = setup();
    texts.failWith({ code: "file_encrypted", retryable: false, format: "pdf" });
    expect(await get({ by: "handles", handles: ["My_Books/1/pdf/0/ab12"] })).toMatchObject({
      ok: false,
      error: { code: "file_encrypted", libraryId: "My_Books" },
    });
  });

  it("is a uuid that names no Book", async () => {
    const id = "uuid:11111111-2222-4333-8444-555555555555";
    expect(await setup().get({ by: "labels", id, labels: ["1"] })).toMatchObject({
      ok: false,
      error: { code: "book_not_found", libraryId: "My_Books" },
    });
  });

  it("is a PDF whose file is gone", async () => {
    expect(await setup().get({ by: "pages", id: 2, pages: [1] })).toMatchObject({
      ok: false,
      error: { code: "format_file_missing", libraryId: "My_Books" },
    });
  });

  it("is a Content Server that does not answer", async () => {
    const { get, server } = setup();
    server.failWith({ code: "unreachable", retryable: true, url: "http://localhost:8080" });
    expect(await get(byPage(1))).toMatchObject({ ok: false, error: { code: "unreachable" } });
  });

  it("is a cancel while an image is drawn", async () => {
    const { get, pdfs } = setup([plate(0), plate(1, "2")]);
    pdfs.failNextWith(ABORTED);
    expect(await get(byLabel("1", "2"))).toMatchObject({ ok: false, error: ABORTED });
    expect(pdfs.drawn).toHaveLength(1);
  });

  it("is a sips that went away after the server started", async () => {
    const converter = { missing: () => undefined, convert: () => Promise.resolve(err(UNAVAILABLE)) };
    const { get, pdfs } = setup(undefined, { converter });
    expect(await get(byPage(1, 2))).toMatchObject({ ok: false, error: UNAVAILABLE });
    expect(pdfs.drawn).toHaveLength(1);
  });
});

/** Why the one drawing of Book 1 has no image over `ports`. */
const skippedBy = async (ports: Partial<GetFiguresPorts>) => {
  const found = await setup([DRAWING], ports).get(byLabel("1", "nope"));
  return found.ok ? found.value.skipped.map(({ reason }) => reason) : found;
};

describe("getFigures, what costs one image", () => {
  it("is an image that cannot be converted", async () => {
    const converter = { missing: () => undefined, convert: () => Promise.resolve(err(BROKEN)) };
    expect(await skippedBy({ converter })).toEqual([{ code: "unread", detail: "broken", retryable: false }]);
  });

  it.each<[ExtractionError, string]>([
    [BROKEN, "broken"],
    [{ code: "conversion_timeout", retryable: true, format: "pdf", seconds: 60 }, "it took longer than 60 s"],
    [{ code: "file_encrypted", retryable: false, format: "pdf" }, "file_encrypted"],
  ])("is a page whose words end in %j", async (error, detail) => {
    const pdfs: PdfImageReader = {
      missing: () => undefined,
      open: (request, read) =>
        new FakePdfImageReader().open(request, (pdf) => read({ ...pdf, words: () => Promise.resolve(err(error)) })),
    };
    expect(await skippedBy({ pdfs })).toEqual([{ code: "unread", detail, retryable: error.retryable }]);
  });
});

describe("getFigures, its download", () => {
  it("ends as the one of a Book text does, and with the call", async () => {
    const { get, server, clock } = setup();
    const { signal } = new AbortController();
    await get(byPage(1), { signal });
    expect(server.downloadLimits).toEqual([{ endsAt: clock.now() + BOOK_TEXT_DOWNLOAD_MS, signal }]);
  });
});

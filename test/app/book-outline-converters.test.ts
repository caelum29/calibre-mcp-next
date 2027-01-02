// #22 Done when: a fixture PDF, a fixture EPUB and an outline-less Book each give an Outline,
// through the use-cases with the real converters and outline readers. Each block skips, with what
// it needs in its name, when the binary is missing; CI installs poppler, not Calibre.
import { describe, expect, it } from "vitest";
import { findBinary } from "../../src/adapters/converters/find-binary.js";
import { createLocalOutlineSourceReader } from "../../src/adapters/converters/local-outline-source-reader.js";
import { createLocalTextExtractor, findConverters } from "../../src/adapters/converters/local-text-extractor.js";
import { createLibraryResolver } from "../../src/app/library-resolver.js";
import { getBookOutline } from "../../src/app/book-outline.js";
import { MAX_SECTION_LEVEL } from "../../src/domain/outline/section-depth.js";
import { createBookTextSource } from "../../src/app/book-text.js";
import { FakeFigureSourceReader } from "../fakes/fake-figure-source-reader.js";
import { aBook, aLibrary } from "../fakes/builders.js";
import { FakeContentServer, formatFileKey } from "../fakes/fake-content-server.js";
import { InMemoryTextCache } from "../fakes/in-memory-text-cache.js";
import { ManualClock } from "../fakes/manual-clock.js";
import { buildEpub } from "../fixtures/books/epub.js";
import { buildPdf } from "../fixtures/books/pdf.js";

const converters = findConverters(process.env);
const pdftohtml = findBinary(process.env, "pdftohtml");
const shelf = aLibrary({ id: "Shelf" });
const prose = [
  "The lighthouse keeper counted the ships that passed in the night.",
  "Nobody knew why.",
  "A short letter, folded twice, lay under the brass telescope.",
];

/** The Outline of a one-Format Book with these bytes, through the real converters. */
async function outlineOf(format: "PDF" | "EPUB", bytes: Buffer) {
  const book = aBook({ formats: [format] });
  const server = new FakeContentServer({
    info: { libraries: [shelf], defaultLibraryId: shelf.id },
    books: { [shelf.id]: [book] },
    files: { [formatFileKey(shelf.id, book.id, format)]: bytes },
  });
  const texts = createBookTextSource({
    clock: new ManualClock(),
    server,
    figures: new FakeFigureSourceReader(),
    extractor: createLocalTextExtractor({ converters }),
    reader: createLocalOutlineSourceReader({ pdftohtml }),
    cache: new InMemoryTextCache(),
  });
  const result = await getBookOutline(
    { libraries: createLibraryResolver({ server }), texts },
    { id: book.id, maxLevel: MAX_SECTION_LEVEL },
  );
  return result.ok ? { source: result.value.source, titles: result.value.sections.map((s) => s.title) } : result.error;
}

describe.skipIf(converters.pdftotext === undefined || pdftohtml === undefined)(
  "PDF Books through pdftotext and pdftohtml (needs poppler)",
  () => {
    it("gives the Outline of a PDF from its bookmarks", async () => {
      const bytes = await buildPdf({
        pages: [{ lines: ["Cover"] }, { lines: ["Arrival", ...prose] }, { lines: ["Departure", ...prose] }],
        outline: [
          { title: "Arrival", page: 2 },
          { title: "Departure", page: 3 },
        ],
      });
      expect(await outlineOf("PDF", bytes)).toEqual({ source: "pdf-outline", titles: ["Arrival", "Departure"] });
    });

    it("gives the Outline of a PDF without bookmarks from its chapter headings", async () => {
      const bytes = await buildPdf({
        pages: [{ lines: ["Chapter 1", ...prose] }, { lines: ["Chapter 2", ...prose] }],
      });
      expect(await outlineOf("PDF", bytes)).toEqual({
        source: "chapters",
        titles: [`Chapter 1 — ${prose[0]}`, `Chapter 2 — ${prose[0]}`],
      });
    });
  },
);

describe.skipIf(converters.ebookConvert === undefined)("EPUB Books through ebook-convert (needs Calibre)", () => {
  it("gives the Outline of an EPUB from its table of contents", async () => {
    const outline = await outlineOf("EPUB", buildEpub({ id: "outline", toc: "nav" }));
    expect(outline).toEqual({ source: "epub-toc", titles: ["Chapter 1", "Chapter 2", "Chapter 3"] });
  }, 120_000);
});

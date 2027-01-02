// The extraction of this checkout: the Figure inventory through its use-case, over the real poppler and a fake
// Content Server that serves the Book file (#965). A raster Figure's box is where the page draws that raster; the
// crop of a vector Figure is not computed before #967.

import { readFileSync } from "node:fs";

import { createLocalFigureSourceReader } from "../../../src/adapters/converters/local-figure-source-reader.js";
import { createLocalTextExtractor, findConverters } from "../../../src/adapters/converters/local-text-extractor.js";
import { createBookTextSource } from "../../../src/app/book-text.js";
import { createFigureInventorySource } from "../../../src/app/figure-inventory.js";
import type { Figure } from "../../../src/domain/figures/book-figures.js";
import { aBook, aLibrary } from "../../fakes/builders.js";
import { FakeContentServer, formatFileKey } from "../../fakes/fake-content-server.js";
import { FakeOutlineSourceReader } from "../../fakes/fake-outline-source-reader.js";
import { InMemoryTextCache } from "../../fakes/in-memory-text-cache.js";
import { stamped } from "../../fakes/text-identity.js";
import { ManualClock } from "../../fakes/manual-clock.js";
import type { BookFile, ExtractedFigure } from "./extraction.js";
import { rasterBoxes } from "./raster-box.js";
import { NOT_COMPUTED } from "./score.js";

const converters = findConverters(process.env);

/** Why this extraction cannot read a Book file, or undefined when it can. */
export function unsupported({ format }: Pick<BookFile, "format">): string | undefined {
  return format === "epub" ? "EPUB Figures come with #968" : undefined;
}

/** The Figures of a PDF, asked as a Slice asks. */
async function inventoryOf(bytes: Uint8Array): Promise<Figure[]> {
  const shelf = aLibrary({ id: "Golden" });
  const book = aBook(stamped("PDF"));
  const server = new FakeContentServer({
    info: { libraries: [shelf], defaultLibraryId: shelf.id },
    books: { [shelf.id]: [book] },
    files: { [formatFileKey(shelf.id, book.id, "PDF")]: bytes },
  });
  const cache = new InMemoryTextCache();
  const figures = createLocalFigureSourceReader({ converters });
  const extractor = createLocalTextExtractor({ converters });
  const texts = createBookTextSource({
    clock: new ManualClock(),
    server,
    extractor,
    reader: new FakeOutlineSourceReader(),
    figures,
    cache,
  });
  const source = createFigureInventorySource({ clock: new ManualClock(), texts, server, figures, cache });
  const read = await source.figures({ libraryId: shelf.id, bookId: book.id });
  if (!read.ok) throw new Error(`no Figures: ${JSON.stringify(read.error)}`);
  return read.value.inventory?.figures ?? [];
}

/**
 * Every captioned Figure of a PDF, its box only on the pages that hold a Golden figure: a box costs a run of pdfimages
 * and a parse of the page.
 */
export async function figuresOf({ path, pages }: Pick<BookFile, "path" | "pages">): Promise<ExtractedPdfFigure[]> {
  const bytes = readFileSync(path);
  const { pdfimages } = converters;
  if (pdfimages === undefined) throw new Error("pdfimages is missing: install poppler");
  const boxes = rasterBoxes({ path, pdfimages }, bytes);
  try {
    const extracted: ExtractedPdfFigure[] = [];
    for (const { page, label, caption, raster } of await inventoryOf(bytes)) {
      const golden = pages.has(page);
      const box = raster === undefined ? NOT_COMPUTED : golden ? await boxes.boxOf(page, raster) : undefined;
      extracted.push({ page, label, caption, ...(box !== undefined && { box }) });
    }
    return extracted;
  } finally {
    await boxes.close();
  }
}

type ExtractedPdfFigure = Extract<ExtractedFigure, { page: number }>;

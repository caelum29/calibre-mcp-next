// The extraction of this checkout: the Figure inventory and the images of calibre_get_figures through their use-cases,
// over the real poppler and a fake Content Server that serves the Book file (#965, #967). It stops before the image
// conversion, which only macOS has: a fake gives the size an image would have. The box of a Figure is the part of the
// page its image shows; for a raster, where the page draws it.

import { readFileSync } from "node:fs";

import { createLocalFigureSourceReader } from "../../../src/adapters/converters/local-figure-source-reader.js";
import { createLocalPdfImageReader } from "../../../src/adapters/converters/local-pdf-image-reader.js";
import { createLocalTextExtractor, findConverters } from "../../../src/adapters/converters/local-text-extractor.js";
import { createBookTextSource } from "../../../src/app/book-text.js";
import { getFigures } from "../../../src/app/get-figures.js";
import { createFigureInventorySource } from "../../../src/app/figure-inventory.js";
import { createLibraryResolver } from "../../../src/app/library-resolver.js";
import type { PdfImageReader } from "../../../src/app/ports/converters.js";
import type { Figure } from "../../../src/domain/figures/book-figures.js";
import { figureHandle } from "../../../src/domain/figures/figure-handle.js";
import type { FigureView } from "../../../src/domain/figures/figure-view.js";
import { aBook, aLibrary } from "../../fakes/builders.js";
import { FakeContentServer, formatFileKey } from "../../fakes/fake-content-server.js";
import { FakeImageConverter } from "../../fakes/fake-image-converter.js";
import { FakeOutlineSourceReader } from "../../fakes/fake-outline-source-reader.js";
import { InMemoryTextCache } from "../../fakes/in-memory-text-cache.js";
import { stamped } from "../../fakes/text-identity.js";
import { ManualClock } from "../../fakes/manual-clock.js";
import type { BookFile, ExtractedFigure } from "./extraction.js";
import { rasterBoxes } from "./raster-box.js";
import type { Box } from "./golden-set.js";

const converters = findConverters(process.env);

/** Why this extraction cannot read a Book file, or undefined when it can. */
export function unsupported({ format }: Pick<BookFile, "format">): string | undefined {
  return format === "epub" ? "EPUB Figures come with #968" : undefined;
}

/** What an image shows, and the size in points of the page it is on. */
interface Drawn {
  view: FigureView;
  page: { width: number; height: number };
}

/** The real reader, which also keeps what it was last asked to draw. */
function watched(reader: PdfImageReader): { pdfs: PdfImageReader; last: () => Drawn | undefined } {
  let last: Drawn | undefined;
  let page = { width: 0, height: 0 };
  const pdfs: PdfImageReader = {
    missing: () => reader.missing(),
    open: (request, read) =>
      reader.open(request, (pdf) =>
        read({
          words: async (number) => {
            const words = await pdf.words(number);
            if (words.ok && words.value) page = words.value;
            return words;
          },
          draw: (view, longestSide) => {
            last = { view, page };
            return pdf.draw(view, longestSide);
          },
        }),
      ),
  };
  return { pdfs, last: () => last };
}

/** The Figures of a PDF and what shows each, asked as the Figures Slice asks. */
async function bookOf(bytes: Uint8Array) {
  const shelf = aLibrary({ id: "Golden" });
  const book = aBook(stamped("PDF"));
  const server = new FakeContentServer({
    info: { libraries: [shelf], defaultLibraryId: shelf.id },
    books: { [shelf.id]: [book] },
    files: { [formatFileKey(shelf.id, book.id, "PDF")]: bytes },
  });
  const cache = new InMemoryTextCache();
  const clock = new ManualClock();
  const figures = createLocalFigureSourceReader({ converters });
  const extractor = createLocalTextExtractor({ converters });
  const reader = new FakeOutlineSourceReader();
  const texts = createBookTextSource({ clock, server, extractor, reader, figures, cache });
  const inventories = createFigureInventorySource({ clock, texts, server, figures, cache });
  const source = { libraryId: shelf.id, bookId: book.id };
  const read = await inventories.figures(source);
  if (!read.ok) throw new Error(`no Figures: ${JSON.stringify(read.error)}`);

  const { pdfs, last } = watched(createLocalPdfImageReader({ converters }));
  const libraries = createLibraryResolver({ server });
  const ports = { libraries, texts, inventories, server, pdfs, converter: new FakeImageConverter(), clock };
  /** What shows one Figure, and the tokens its image costs; undefined when none was drawn. */
  const imageOf = async (figure: Figure) => {
    const handles = [figureHandle({ ...source, format: "pdf" }, figure)];
    const shown = await getFigures(ports, { named: { by: "handles", handles }, detail: "standard" });
    if (!shown.ok) throw new Error(`no image of Figure ${figure.label}: ${JSON.stringify(shown.error)}`);
    const [image] = shown.value.figures;
    const drawn = last();
    return image && drawn && { ...drawn, tokens: tokensOf(image.image) };
  };
  return { figures: read.value.inventory?.figures ?? [], imageOf };
}

const PIXELS_PER_TOKEN = 750;
const tokensOf = ({ width, height }: { width: number; height: number }) =>
  Math.round((width * height) / PIXELS_PER_TOKEN);

/** The part of its page a view shows, without a raster, whose place only the page says. */
const boxOfView = ({ view, page }: Drawn): Box =>
  view.kind === "crop" ? [0, view.top, view.width, view.bottom] : [0, 0, page.width, page.height];

/**
 * Every captioned Figure of a PDF, its image only on the pages that hold a Golden figure: an image costs runs of
 * poppler, and the place of a raster a parse of the page.
 */
export async function figuresOf({ path, pages }: Pick<BookFile, "path" | "pages">): Promise<ExtractedPdfFigure[]> {
  const bytes = readFileSync(path);
  const { pdfimages } = converters;
  if (pdfimages === undefined) throw new Error("pdfimages is missing: install poppler");
  const boxes = rasterBoxes({ path, pdfimages }, bytes);
  try {
    const { figures, imageOf } = await bookOf(bytes);
    const extracted: ExtractedPdfFigure[] = [];
    for (const figure of figures) {
      const { page, label, caption, raster } = figure;
      const image = pages.has(page) ? await imageOf(figure) : undefined;
      const box = image?.view.kind === "raster" && raster ? await boxes.boxOf(page, raster) : image && boxOfView(image);
      extracted.push({ page, label, caption, ...(box && { box }), ...(image && { tokens: image.tokens }) });
    }
    return extracted;
  } finally {
    await boxes.close();
  }
}

type ExtractedPdfFigure = Extract<ExtractedFigure, { page: number }>;

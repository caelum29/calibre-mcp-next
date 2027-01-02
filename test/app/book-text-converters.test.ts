// Use-case seam with the real converters (#20): every synthetic book in test/fixtures/books/ gives
// Book text or the ErrorCode its row names. The only tests that run pdftotext and ebook-convert;
// each block is skipped, with what it needs in its name, when the binary is not installed. CI
// installs poppler, not Calibre.
import { describe, expect, it } from "vitest";
import { findConverters, createLocalTextExtractor } from "../../src/adapters/converters/local-text-extractor.js";
import { createBookTextSource } from "../../src/app/book-text.js";
import { aBook, aLibrary } from "../fakes/builders.js";
import { FakeContentServer, formatFileKey } from "../fakes/fake-content-server.js";
import { FakeFigureSourceReader } from "../fakes/fake-figure-source-reader.js";
import { FakeOutlineSourceReader } from "../fakes/fake-outline-source-reader.js";
import { InMemoryTextCache } from "../fakes/in-memory-text-cache.js";
import { ManualClock } from "../fakes/manual-clock.js";
import { EPUB_VARIANTS, PDF_VARIANTS, type BookVariant } from "../fixtures/books/variants.js";

const converters = findConverters(process.env);
const shelf = aLibrary({ id: "Shelf" });

/** The Book text the use-case gives for one synthetic book, or its ErrorCode. */
async function extract(variant: BookVariant) {
  const book = aBook({ formats: [variant.format.toUpperCase()] });
  const server = new FakeContentServer({
    info: { libraries: [shelf], defaultLibraryId: shelf.id },
    books: { [shelf.id]: [book] },
    files: { [formatFileKey(shelf.id, book.id, variant.format)]: await variant.build() },
  });
  const extractor = createLocalTextExtractor({ converters });
  const reader = new FakeOutlineSourceReader();
  const source = createBookTextSource({
    clock: new ManualClock(),
    server,
    figures: new FakeFigureSourceReader(),
    extractor,
    reader,
    cache: new InMemoryTextCache(),
  });
  return source.bookText({ libraryId: shelf.id, bookId: book.id });
}

async function expectAsTheRowSays(variant: BookVariant): Promise<void> {
  const result = await extract(variant);
  // text: no marker of the row is missing from it; a failure: its code
  const outcome = result.ok
    ? { missingMarkers: variant.markers.filter((m) => !result.value.text.includes(m)) }
    : { code: result.error.code };
  expect(outcome).toEqual(variant.code === undefined ? { missingMarkers: [] } : { code: variant.code });
}

describe.skipIf(converters.pdftotext === undefined)("PDF books through pdftotext (needs poppler)", () => {
  it.each(PDF_VARIANTS)("$id ($kind) gives text or its ErrorCode", expectAsTheRowSays, 30_000);

  it("turns the ligatures of the liga book into letters", async () => {
    const result = await extract(PDF_VARIANTS.find((v) => v.id === "pdf-liga")!);
    expect(result.ok && result.value.text).toContain("Ligatures: final flow office.");
  });

  it("marks the encrypted book not retryable", async () => {
    const result = await extract(PDF_VARIANTS.find((v) => v.id === "pdf-encrypted")!);
    expect(result).toEqual({ ok: false, error: { code: "file_encrypted", retryable: false, format: "pdf" } });
  });
});

// ebook-convert takes seconds per book: one row of each outcome here; RUN_CALIBRE_TESTS=1 runs all.
const EPUB_SAMPLE = new Set(["epub-nav", "epub-cyr", "epub-drm", "epub-image-only", "epub-truncated"]);
const epubRows = process.env["RUN_CALIBRE_TESTS"] ? EPUB_VARIANTS : EPUB_VARIANTS.filter((v) => EPUB_SAMPLE.has(v.id));

describe.skipIf(converters.ebookConvert === undefined)("EPUB books through ebook-convert (needs Calibre)", () => {
  it.each(epubRows)("$id ($kind) gives text or its ErrorCode", expectAsTheRowSays, 120_000);
});

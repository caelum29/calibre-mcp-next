// Use-case seam (#914): what a Book text carries beside its text. The Text fingerprint is the
// SHA-256 of the normalised text: equal fingerprints, equal text. Over the in-memory fakes.
import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import { createBookTextSource } from "../../src/app/book-text.js";
import type { Book } from "../../src/domain/book/book.js";
import type { ConverterLabel } from "../../src/domain/book-text/converter-label.js";
import { TEXT_RULES_VERSION } from "../../src/domain/book-text/text-identity.js";
import { ok } from "../../src/domain/kernel/result.js";
import { aBook, aLibrary } from "../fakes/builders.js";
import { FakeContentServer, formatFileKey } from "../fakes/fake-content-server.js";
import { FakeFigureSourceReader } from "../fakes/fake-figure-source-reader.js";
import { FakeOutlineSourceReader } from "../fakes/fake-outline-source-reader.js";
import { FakeTextExtractor } from "../fakes/fake-text-extractor.js";
import { InMemoryTextCache } from "../fakes/in-memory-text-cache.js";
import { fromLastModified, SOME_STAMP, stamped } from "../fakes/text-identity.js";
import { ManualClock } from "../fakes/manual-clock.js";
import { PAGE_OF_PROSE } from "../fixtures/books/text.js";

const shelf = aLibrary({ id: "Shelf" });
const sha256 = (text: string) => createHash("sha256").update(text, "utf8").digest("hex");

/** What the extractor says made the text, and the cache to share between two sources. */
interface Source {
  made?: { converter: ConverterLabel; converterVersion?: string };
  cache?: InMemoryTextCache;
}

/** A source over one Book whose file converts to `raw`. */
function setup(
  book: Book,
  raw: string,
  { made = { converter: "pdftotext" }, cache = new InMemoryTextCache() }: Source = {},
) {
  const server = new FakeContentServer({
    info: { libraries: [shelf], defaultLibraryId: shelf.id },
    books: { [shelf.id]: [book] },
    files: Object.fromEntries(
      book.formats.map((f) => [formatFileKey(shelf.id, book.id, f), new TextEncoder().encode(raw)]),
    ),
  });
  const extractor = new FakeTextExtractor((file) => ok({ text: new TextDecoder().decode(file.bytes), ...made }));
  const source = createBookTextSource({
    clock: new ManualClock(),
    server,
    figures: new FakeFigureSourceReader(),
    extractor,
    reader: new FakeOutlineSourceReader(),
    cache,
  });
  const text = async () => {
    const result = await source.bookText({ libraryId: shelf.id, bookId: book.id });
    if (!result.ok) throw new Error(result.error.code);
    return result.value;
  };
  return { extractor, cache, text };
}

describe("BookTextSource, the Book text's identity", () => {
  it("carries the fingerprint of the normalised text, how it was made and what from", async () => {
    const book = aBook(stamped("PDF"));
    const { text } = setup(book, `ﬁrst page ${PAGE_OF_PROSE}`, {
      made: { converter: "pdftotext", converterVersion: "26.11.0" },
    });
    const want = `first page ${PAGE_OF_PROSE}`;
    expect(await text()).toEqual({
      format: "pdf",
      text: want,
      outlineSources: {},
      textFingerprint: sha256(want),
      textRulesVersion: TEXT_RULES_VERSION,
      converter: "pdftotext",
      converterVersion: "26.11.0",
      madeFrom: SOME_STAMP,
    });
  });

  it("gives the same on the cache hit that follows, converting once", async () => {
    const book = aBook({ formats: ["PDF"] });
    const { text, extractor } = setup(book, PAGE_OF_PROSE, {
      made: { converter: "pdftotext", converterVersion: "26.11.0" },
    });
    const first = await text();
    expect(await text()).toEqual(first);
    expect([first.textFingerprint, extractor.calls.length]).toEqual([sha256(PAGE_OF_PROSE), 1]);
  });

  it("gives another fingerprint for another converted text", async () => {
    const book = aBook({ formats: ["PDF"] });
    const one = await setup(book, PAGE_OF_PROSE).text();
    const other = await setup(book, `${PAGE_OF_PROSE} And one line more.`).text();
    expect(other.textFingerprint).not.toBe(one.textFingerprint);
  });

  it("keeps the fingerprint when only the last_modified of a Book without a Format stamp changed", async () => {
    const book = aBook({ formats: ["PDF"], formatSizes: [] });
    const first = setup(book, PAGE_OF_PROSE);
    const before = await first.text();
    const changed = { ...book, lastModified: "2026-11-26T10:00:00+00:00" };
    const second = setup(changed, PAGE_OF_PROSE, { cache: first.cache });
    const after = await second.text();
    expect([after.textFingerprint, after.madeFrom, second.extractor.calls.length]).toEqual([
      before.textFingerprint,
      fromLastModified(changed.lastModified),
      1,
    ]);
  });

  it("records an unknown version for a converter that gave none", async () => {
    const book = aBook({ formats: ["EPUB"] });
    const { text } = setup(book, PAGE_OF_PROSE, { made: { converter: "ebook-convert" } });
    expect((await text()).converterVersion).toBe("unknown");
  });

  it("records no version for a TXT, which no converter made", async () => {
    const book = aBook({ formats: ["TXT"] });
    const { text } = setup(book, PAGE_OF_PROSE, { made: { converter: "raw" } });
    const made = await text();
    expect([made.converter, made.converterVersion]).toEqual(["raw", undefined]);
  });
});

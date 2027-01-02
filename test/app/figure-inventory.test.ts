// Use-case seam (#965): the Figure inventory of a PDF is read when its Book text is converted, from the same
// download, and cached with it. A failed or missing source leaves the Book text readable, and an inventory of other
// Figure rules is read again without converting the Book. Over the in-memory fakes.
import { describe, expect, it } from "vitest";
import { createBookTextSource } from "../../src/app/book-text.js";
import { createFigureInventorySource } from "../../src/app/figure-inventory.js";
import type { ExtractionError } from "../../src/domain/book-text/extraction-error.js";
import { FIGURE_RULES_VERSION } from "../../src/domain/figures/book-figures.js";
import { ok } from "../../src/domain/kernel/result.js";
import { aBook, aLibrary } from "../fakes/builders.js";
import { FakeContentServer, formatFileKey } from "../fakes/fake-content-server.js";
import { FakeFigureSourceReader } from "../fakes/fake-figure-source-reader.js";
import { FakeOutlineSourceReader } from "../fakes/fake-outline-source-reader.js";
import { FakeTextExtractor } from "../fakes/fake-text-extractor.js";
import { InMemoryTextCache } from "../fakes/in-memory-text-cache.js";
import { SOME_STAMP, stamped } from "../fakes/text-identity.js";
import { ManualClock } from "../fakes/manual-clock.js";
import { PAGE_OF_PROSE } from "../fixtures/books/text.js";

const shelf = aLibrary({ id: "Shelf" });

// page 1 has a raster Figure with a ligature in its Caption, page 2 a vector one on its first line, page 3 a
// picture with no Caption
const RAW = [
  `${PAGE_OF_PROSE}\n\nFigure 1.1. The ﬁrst ferry of the morning.\n`,
  "Figure 1.2. A lantern on the pier.\n\nMore prose.\n",
  "The closing page.\n",
]
  .map((page) => `${page}\f`)
  .join("");
const TEXT = RAW.replace("ﬁ", "fi");
const raster = (page: number, num: number) => ({
  page,
  num,
  type: "image",
  width: 900,
  height: 600,
  xPpi: 300,
  yPpi: 300,
});
const RASTERS = [raster(1, 0), raster(3, 1)];

const FERRY = { index: 0, page: 1, label: "1.1", caption: "The first ferry of the morning." };
const LANTERN = { index: 1, page: 2, label: "1.2", caption: "A lantern on the pier." };
const INVENTORY = {
  rulesVersion: FIGURE_RULES_VERSION,
  figures: [
    { ...FERRY, offset: TEXT.indexOf("Figure 1.1"), raster: { image: 0, width: 900, height: 600 } },
    { ...LANTERN, offset: TEXT.indexOf("Figure 1.2") },
  ],
  uncaptioned: 1,
};
const TIMEOUT: ExtractionError = { code: "conversion_timeout", retryable: true, format: "pdf", seconds: 120 };

/** Both sources over one Book of `format`, whose converter gives `text`. */
function setup({ format = "PDF", extractor = new FakeTextExtractor() } = {}) {
  const book = aBook(stamped(format));
  const server = new FakeContentServer({
    info: { libraries: [shelf], defaultLibraryId: shelf.id },
    books: { [shelf.id]: [book] },
    files: { [formatFileKey(shelf.id, book.id, format)]: new TextEncoder().encode(RAW) },
  });
  const reader = new FakeFigureSourceReader({ rasters: RASTERS });
  const cache = new InMemoryTextCache();
  const texts = createBookTextSource({
    clock: new ManualClock(),
    server,
    extractor,
    reader: new FakeOutlineSourceReader(),
    figures: reader,
    cache,
  });
  const clock = new ManualClock();
  const source = createFigureInventorySource({ clock, texts, server, figures: reader, cache });
  const request = { libraryId: shelf.id, bookId: book.id };
  const key = { ...request, format: format.toLowerCase(), madeFrom: SOME_STAMP };
  const inventory = async () => {
    const read = await source.figures(request);
    return read.ok ? read.value.inventory : read.error;
  };
  /** How often the file was downloaded, converted, and read for Figures. */
  const work = () => [server.downloads.length, extractor.calls.length, reader.reads.length];
  return { server, reader, cache, texts, source, clock, request, key, inventory, work };
}

describe("FigureInventorySource, a PDF", () => {
  it("gives each Figure its label, page, normalised Caption, offset in the Book text and raster", async () => {
    const { source, request, texts } = setup();
    const text = await texts.bookText(request);
    expect(text.ok && text.value.text).toBe(TEXT);
    expect(await source.figures(request)).toEqual(
      ok({
        format: "pdf",
        textFingerprint: text.ok ? text.value.textFingerprint : "",
        inventory: INVENTORY,
      }),
    );
  });

  it("is read with the Book text from one download, and answered from the cache after that", async () => {
    const { texts, request, inventory, work, reader } = setup();
    await texts.bookText(request);
    expect(work()).toEqual([1, 1, 1]);
    expect(reader.reads[0]?.pageText).toBe(RAW);
    expect([await inventory(), await inventory(), work()]).toEqual([INVENTORY, INVENTORY, [1, 1, 1]]);
  });
});

describe("FigureInventorySource, a source that fails", () => {
  it("leaves the Book text readable and cached, and says why the Figures are not there", async () => {
    const { texts, request, reader, inventory, work } = setup();
    reader.failNextWith(TIMEOUT);
    expect(await texts.bookText(request)).toMatchObject({ ok: true, value: { text: TEXT } });
    expect(await texts.bookText(request)).toMatchObject({ ok: true, value: { text: TEXT } });
    expect(work()).toEqual([1, 1, 1]);
    reader.failNextWith(TIMEOUT);
    expect(await inventory()).toEqual(TIMEOUT);
  });

  it("is read again on the next call for Figures, without converting the Book, and then cached", async () => {
    const { texts, request, reader, inventory, work } = setup();
    reader.failNextWith(TIMEOUT);
    await texts.bookText(request);
    expect([await inventory(), await inventory(), work()]).toEqual([INVENTORY, INVENTORY, [2, 1, 2]]);
  });

  it.each(["pdftotext", "pdfimages"] as const)(
    "names %s when it is missing, and downloads nothing for it",
    async (program) => {
      const { texts, request, reader, inventory, server } = setup();
      reader.uninstall(program);
      expect(await texts.bookText(request)).toMatchObject({ ok: true, value: { text: TEXT } });
      expect(await inventory()).toEqual({
        code: "converter_missing",
        retryable: false,
        format: "pdf",
        converter: program,
      });
      expect(server.downloads).toHaveLength(1);
    },
  );

  it("gives the download's own error when the file cannot be fetched again", async () => {
    const { texts, request, reader, inventory, server } = setup();
    reader.failNextWith(TIMEOUT);
    await texts.bookText(request);
    server.failDownloadWith({ code: "unreachable", retryable: true, url: "http://127.0.0.1:8080" });
    expect(await inventory()).toMatchObject({ code: "unreachable" });
  });

  it("caches nothing when the call was cancelled while the Figures were read", async () => {
    const { texts, request, reader, cache, key } = setup();
    reader.failNextWith({ code: "conversion_aborted", retryable: true, format: "pdf" });
    expect(await texts.bookText(request)).toMatchObject({ ok: false, error: { code: "conversion_aborted" } });
    expect(await cache.get(key)).toBeUndefined();
  });

  it("gives the Book text's own error for a Book that has no text", async () => {
    const extractor = new FakeTextExtractor(() => ok({ text: "\f\f", converter: "pdftotext" }));
    const { inventory, reader } = setup({ extractor });
    expect(await inventory()).toMatchObject({ code: "no_text_layer" });
    expect(reader.reads).toEqual([]);
  });
});

describe("FigureInventorySource, another Figure rules version", () => {
  it("reads the inventory again, without converting the Book text again, and caches it", async () => {
    const { texts, request, cache, key, inventory, work } = setup();
    await texts.bookText(request);
    const entry = await cache.get(key);
    if (!entry) throw new Error("the Book text is not cached");
    await cache.put(key, { ...entry, figures: { ...INVENTORY, rulesVersion: FIGURE_RULES_VERSION - 1, figures: [] } });
    expect([await inventory(), await inventory(), work()]).toEqual([INVENTORY, INVENTORY, [2, 1, 2]]);
  });
});

describe("FigureInventorySource, other texts", () => {
  it("gives the Figures 20 seconds inside a read of the Book, and no total when they are asked for", async () => {
    const { reader, inventory } = setup();
    reader.failNextWith(TIMEOUT);
    expect(await inventory()).toEqual(INVENTORY);
    expect(reader.reads.map(({ totalMs }) => totalMs)).toEqual([20_000, undefined]);
  });

  it("gives a read for a caller no more than the time it asks for", async () => {
    const { reader, source, request } = setup();
    reader.failNextWith(TIMEOUT);
    await source.figures({ ...request, figuresMs: 5000 });
    expect(reader.reads.map(({ totalMs }) => totalMs)).toEqual([20_000, 5000]);
  });

  it("counts the download in the time a caller asks for", async () => {
    const { reader, source, server, clock, request } = setup();
    reader.failNextWith(TIMEOUT);
    await source.figures({ ...request, figuresMs: 5000 });
    // the download inside the read of the Book keeps its own limit
    expect(server.downloadLimits.map(({ endsAt = 0 }) => endsAt - clock.now())).toEqual([45_000, 5000]);
  });

  it("starts no read when the download used up the time a caller asks for", async () => {
    const { reader, source, server, clock, request, texts } = setup();
    reader.failNextWith(TIMEOUT);
    await texts.bookText(request);
    const download = server.formatFile.bind(server);
    server.formatFile = (file, limits) => {
      clock.advance(5000);
      return download(file, limits);
    };
    expect(await source.figures({ ...request, figuresMs: 5000 })).toEqual({
      ok: false,
      error: { code: "conversion_timeout", retryable: true, format: "pdf", seconds: 5 },
    });
    expect(reader.reads).toHaveLength(1);
  });

  it("reads the Figures of a Book text the cache cannot hold, each time", async () => {
    const { texts, server, reader, request } = setup();
    const source = createFigureInventorySource({
      clock: new ManualClock(),
      texts,
      server,
      figures: reader,
      cache: new InMemoryTextCache(0),
    });
    expect(await source.figures(request)).toMatchObject({ ok: true, value: { inventory: INVENTORY } });
    expect(await source.figures(request)).toMatchObject({ ok: true, value: { inventory: INVENTORY } });
    expect(reader.reads).toHaveLength(3);
  });

  it("has no inventory for a Format that is no PDF, and reads none", async () => {
    const { source, request, reader } = setup({ format: "MOBI" });
    expect(await source.figures(request)).toMatchObject({ ok: true, value: { format: "mobi", inventory: undefined } });
    expect(reader.reads).toEqual([]);
  });

  it("finds a Figure's place by its caption line alone in a PDF that ebook-convert converted", async () => {
    // without pdftotext the Book text has no page breaks; the Caption of Figure 1.2 is lost in it
    const converted = `${PAGE_OF_PROSE}\n\nFigure 1.1. The first ferry of the morning.\n\nMore prose.\n`;
    const extractor = new FakeTextExtractor(() => ok({ text: converted, converter: "ebook-convert" }));
    const { inventory, reader } = setup({ extractor });
    const read = await inventory();
    expect(read).toEqual({
      ...INVENTORY,
      figures: [{ ...INVENTORY.figures[0], offset: converted.indexOf("Figure 1.1") }, LANTERN],
    });
    // the caption scan needs pdftotext's pages, which ebook-convert's text does not have
    expect(reader.reads[0]?.pageText).toBeUndefined();
  });
});

// Use-case seam (#967): up to 3 images of a PDF Book, of Figures named by Handles or labels or of whole pages: how a
// label matches, which part of the page shows a Figure, how large an image is, and each way a call can fail. Over the
// in-memory fakes, the Handles as calibre_list_figures gives them.
import { describe, expect, it } from "vitest";
import { getFigures, type GetFiguresRequest } from "../../src/app/get-figures.js";
import { createLibraryResolver } from "../../src/app/library-resolver.js";
import { listFigures } from "../../src/app/list-figures.js";
import type { BboxWord } from "../../src/domain/figures/band.js";
import type { ShownFigures } from "../../src/domain/figures/shown-figures.js";
import type { Result } from "../../src/domain/kernel/result.js";
import { aBook, aLibrary } from "../fakes/builders.js";
import { FakeBookTextSource } from "../fakes/fake-book-text-source.js";
import { FakeContentServer, formatFileKey } from "../fakes/fake-content-server.js";
import { FakeFigureInventorySource, type FakeInventory } from "../fakes/fake-figure-inventory-source.js";
import { FakeImageConverter } from "../fakes/fake-image-converter.js";
import { FakePdfImageReader } from "../fakes/fake-pdf-image-reader.js";
import { ManualClock } from "../fakes/manual-clock.js";

const myBooks = aLibrary({ id: "My_Books", name: "My Books" });
const work = aLibrary({ id: "Work", name: "Work" });
const UUID = "5f6c1c4e-8a0b-4c63-9d39-2f6a0d1e7b11";

const TEXT = [
  "A word before it all.\n",
  "Ferries\nFigure 1.1. The first ferry.\nFigure 1.2. A lantern.\n",
  "Harbours\nFigure 2.1. The pier at noon.\nFigure 2.1a. The pier at dusk.\n",
]
  .map((page) => `${page}\f`)
  .join("");
const pdfOutline = [
  { title: "Ferries", level: 1, page: 2 },
  { title: "Harbours", level: 1, page: 3 },
];
const PDF = { text: TEXT, outlineSources: { pdfOutline } };
const at = (words: string): number => TEXT.indexOf(words);

// one raster shows the ferry; the others need a crop of their page
const FERRY = {
  index: 0,
  page: 2,
  label: "1.1",
  caption: "The first ferry.",
  offset: at("Figure 1.1"),
  raster: { image: 4, width: 900, height: 600 },
};
const LANTERN = { index: 2, page: 2, label: "1.2", caption: "A lantern.", offset: at("Figure 1.2") };
const PIER = { index: 5, page: 3, label: "2.1", caption: "The pier at noon.", offset: at("Figure 2.1") };
const DUSK = { index: 6, page: 3, label: "2.1a", caption: "The pier at dusk.", offset: at("Figure 2.1a") };
const FIGURES: FakeInventory = { figures: [FERRY, LANTERN, PIER, DUSK], uncaptioned: 2 };

/** The words of a line of a page, set from the left at `top`, 10 points high. */
const line = (text: string, top: number): BboxWord[] =>
  text.split(" ").map((word, i) => ({ x0: 60 + i * 50, y0: top, x1: 100 + i * 50, y1: top + 10, text: word }));
const WORDS = {
  2: [
    ...line("as Figure 1.2 shows below", 40),
    ...line("Figure 1.1. The first ferry.", 200),
    ...line("Figure 1.2. A lantern.", 500),
  ],
};

interface Setup {
  figures?: FakeInventory;
  bytesAt?: (maxSide: number) => number;
}

function setup({ figures = FIGURES, bytesAt }: Setup = {}) {
  const shelf = [
    aBook({ id: 1, uuid: UUID, formats: ["EPUB", "PDF"] }),
    aBook({ id: 2, formats: ["PDF"] }),
    aBook({ id: 3, formats: ["EPUB"] }),
  ];
  const server = new FakeContentServer({
    info: { libraries: [myBooks, work], defaultLibraryId: myBooks.id },
    books: { [myBooks.id]: shelf, [work.id]: [aBook({ id: 1, formats: ["PDF"] })] },
    files: Object.fromEntries(
      [1, 2].map((id) => [formatFileKey(myBooks.id, id, "PDF"), new TextEncoder().encode(`file ${id}`)]),
    ),
  });
  const texts = new FakeBookTextSource({
    "My_Books/1": { epub: "An EPUB of the same Book.", pdf: PDF },
    "My_Books/2": { pdf: PDF },
    "My_Books/3": { epub: "No PDF here." },
    "Work/1": { pdf: PDF },
  });
  const inventories = new FakeFigureInventorySource(texts, {
    "My_Books/1": figures,
    "My_Books/2": figures,
    "Work/1": figures,
  });
  const pdfs = new FakePdfImageReader({ pageCount: 3, words: WORDS });
  const converter = new FakeImageConverter(bytesAt);
  const libraries = createLibraryResolver({ server });
  const ports = { libraries, texts, inventories, server, pdfs, converter, clock: new ManualClock() };
  const get = (request: Partial<GetFiguresRequest> & Pick<GetFiguresRequest, "named">) =>
    getFigures(ports, { detail: "standard", ...request });
  const labels = (...asked: string[]) => get({ named: { by: "labels", id: 1, labels: asked } });
  const pages = (...asked: number[]) => get({ named: { by: "pages", id: 1, pages: asked } });
  const handles = (...asked: string[]) => get({ named: { by: "handles", handles: asked } });
  /** The Handle calibre_list_figures gives the Figure `label` of a Book. */
  const handleOf = async (id: number, label: string, library?: string): Promise<string> => {
    const list = await listFigures({ libraries, texts, inventories }, { id, library, limit: 30 });
    return (list.ok && list.value.figures.find((figure) => figure.label === label)?.handle) || "";
  };
  return { server, texts, inventories, pdfs, converter, get, labels, pages, handles, handleOf };
}

const shown = (result: Result<ShownFigures, unknown>): ShownFigures => {
  if (!result.ok) throw new Error(`expected images, got ${JSON.stringify(result.error)}`);
  return result.value;
};
const labelsOf = (result: Result<ShownFigures, unknown>) => shown(result).figures.map(({ label }) => label);

describe("getFigures by label", () => {
  it("gives the Figure with its name, Book, Caption, section, page, Handle and image in one call", async () => {
    const { labels, handleOf } = setup();
    expect(shown(await labels("1.1"))).toEqual({
      libraryId: "My_Books",
      figures: [
        {
          bookId: 1,
          format: "pdf",
          name: "Figure 1.1, Book 1, PDF page 2",
          handle: await handleOf(1, "1.1"),
          label: "1.1",
          caption: "The first ferry.",
          section: { label: ["Ferries"], start: at("Ferries"), end: at("Harbours"), index: 0 },
          pageLabel: 2,
          view: "raster",
          image: { bytes: new Uint8Array(1000), mimeType: "image/png", width: 300, height: 300 },
        },
      ],
      notFound: [],
      skipped: [],
      skippedCount: 0,
    });
  });

  it.each([
    "1.1",
    "1-1",
    "1–1",
    "Figure 1.1",
    "figure 1-1",
    "Fig. 1.1",
    "Fig 1.1.",
    "Рис. 1.1",
    "рис.1-1",
    "Рисунок 1.1",
  ])("matches the label %j on its number", async (label) => {
    expect(labelsOf(await setup().labels(label))).toEqual(["1.1"]);
  });

  it("counts a letter after the number", async () => {
    const { labels } = setup();
    expect([labelsOf(await labels("2.1")), labelsOf(await labels("2.1a"))]).toEqual([["2.1"], ["2.1a"]]);
  });

  it("names a label that no Figure has beside the Figures it found, as the call gave it", async () => {
    const found = await setup().labels("Fig. 9.9", "1.2", "Table 1.1");
    expect([labelsOf(found), shown(found).notFound]).toEqual([["1.2"], ["Fig. 9.9", "Table 1.1"]]);
  });

  it("answers a call whose labels all match nothing without a download", async () => {
    const { labels, server } = setup();
    expect(shown(await labels("9.9"))).toMatchObject({ libraryId: "My_Books", figures: [], notFound: ["9.9"] });
    expect(server.downloads).toEqual([]);
  });

  it("gives a Figure named twice once", async () => {
    expect(labelsOf(await setup().labels("1.1", "Figure 1-1"))).toEqual(["1.1"]);
  });

  it("gives both Figures that carry a label, each with its own Handle", async () => {
    const twin = { ...LANTERN, index: 9, page: 3, label: "1-1", caption: "Another first." };
    const { figures } = shown(await setup({ figures: { figures: [FERRY, twin] } }).labels("1.1"));
    expect(figures.map(({ caption }) => caption)).toEqual(["The first ferry.", "Another first."]);
    expect(new Set(figures.map(({ handle }) => handle)).size).toBe(2);
  });

  it("gives 3 images of a label that more Figures carry, one for each label first, and names the rest", async () => {
    const ones = [1, 2, 3, 4].map((n) => ({ index: n, page: n, label: "1", caption: `Article ${n}.` }));
    const two = { index: 8, page: 2, label: "2", caption: "The other one." };
    const { labels, handleOf } = setup({ figures: { figures: [...ones, two] } });
    const { figures, skipped, skippedCount } = shown(await labels("1", "2"));
    expect(new Set(figures.map(({ caption }) => caption))).toEqual(
      new Set(["Article 1.", "Article 2.", "The other one."]),
    );
    expect(skippedCount).toBe(2);
    expect(skipped[0]).toMatchObject({ name: "Figure 1, Book 1, PDF page 3", reason: { code: "over_limit" } });
    expect(skipped[0]?.handle).toMatch(/^My_Books\/1\/pdf\/3\//);
    expect(await handleOf(1, "1")).not.toBe(skipped[0]?.handle);
  });

  it("names 10 of the many Figures that carry a label, and counts them all", async () => {
    const ones = Array.from({ length: 40 }, (_, n) => ({ index: n, page: 1, label: "1", caption: `Article ${n}.` }));
    const { skipped, skippedCount } = shown(await setup({ figures: { figures: ones } }).labels("1"));
    expect([skipped.length, skippedCount]).toEqual([10, 37]);
  });

  it("gives the whole Caption, which a list would cut", async () => {
    const caption = "A lantern on the pier. ".repeat(40).trim();
    const found = await setup({ figures: { figures: [{ ...LANTERN, caption }] } }).labels("1.2");
    expect(shown(found).figures[0]?.caption).toBe(caption);
  });

  it("takes the Book by uuid and in another Library", async () => {
    const { get } = setup();
    const named = { by: "labels", labels: ["1.1"] } as const;
    expect(shown(await get({ named: { ...named, id: `uuid:${UUID}` } })).figures[0]?.bookId).toBe(1);
    expect(shown(await get({ named: { ...named, id: 1 }, library: "Work" })).libraryId).toBe("Work");
  });

  it("gives no section for an inventory of another Book text, whose offsets point elsewhere", async () => {
    const { labels, inventories } = setup();
    inventories.ofAnotherText();
    expect(shown(await labels("1.1")).figures[0]).toMatchObject({ section: null, pageLabel: 2 });
  });
});

describe("getFigures, what shows a Figure", () => {
  it("is its raster when one raster does", async () => {
    const { labels, pdfs } = setup();
    await labels("1.1");
    expect(pdfs.drawn.map(({ view }) => view)).toEqual([{ kind: "raster", page: 2, image: 4 }]);
  });

  it("is else the page from the Caption before down to its own, and the name says so", async () => {
    const { labels, pdfs } = setup();
    const { figures } = shown(await labels("1.2"));
    expect(figures[0]).toMatchObject({ view: "crop", name: "Figure 1.2, Book 1, cut from PDF page 2" });
    // from the bottom of the Caption of Figure 1.1 to 3 points under its own; not at the reference in the prose
    expect(pdfs.drawn).toEqual([
      { view: { kind: "crop", page: 2, width: 595, top: 210, bottom: 513 }, longestSide: 1024 },
    ]);
  });

  it("is the whole page when its Caption is not found there, and the name says so", async () => {
    const { labels, pdfs } = setup();
    const { figures } = shown(await labels("2.1"));
    expect(figures[0]).toMatchObject({ view: "page", name: "Figure 2.1, Book 1, whole PDF page 3" });
    expect(pdfs.drawn.map(({ view }) => view)).toEqual([{ kind: "page", page: 3 }]);
  });
});

describe("getFigures by page", () => {
  it("gives a page of a scan as it is printed, and reads no Book text", async () => {
    const { pages, texts, pdfs } = setup();
    texts.failWith({ code: "no_text_layer", retryable: false, format: "pdf", reason: "a scan" });
    expect(shown(await pages(3)).figures).toEqual([
      {
        bookId: 1,
        format: "pdf",
        name: "PDF page 3, Book 1",
        handle: null,
        label: null,
        caption: null,
        section: null,
        pageLabel: 3,
        view: "page",
        image: { bytes: new Uint8Array(1000), mimeType: "image/png", width: 724, height: 1024 },
      },
    ]);
    expect([texts.requests, pdfs.drawn.map(({ view }) => view)]).toEqual([[], [{ kind: "page", page: 3 }]]);
  });

  it("names a page the PDF does not have beside the ones it has", async () => {
    const found = shown(await setup().pages(0, 2, 99));
    expect([found.figures.map(({ pageLabel }) => pageLabel), found.notFound]).toEqual([[2], ["0", "99"]]);
  });

  it("gives a page named twice once", async () => {
    expect(shown(await setup().pages(2, 2)).figures).toHaveLength(1);
  });
});

describe("getFigures by Handle", () => {
  it("takes the Handles of several Books of a list, and each Figure names its Book", async () => {
    const { handles, handleOf, server } = setup();
    const asked = [await handleOf(1, "1.1"), await handleOf(2, "1.2"), await handleOf(1, "2.1")];
    const { figures } = shown(await handles(...asked));
    expect(new Set(figures.map(({ bookId, label, handle }) => `${bookId} ${label} ${handle}`))).toEqual(
      new Set([`1 1.1 ${asked[0]}`, `2 1.2 ${asked[1]}`, `1 2.1 ${asked[2]}`]),
    );
    expect(server.downloads).toHaveLength(2);
  });

  it("reads the Library a Handle names", async () => {
    const { handles, handleOf } = setup();
    expect(shown(await handles(await handleOf(1, "1.1", "Work"))).libraryId).toBe("Work");
  });

  it("gives a Handle named twice once", async () => {
    const { handles, handleOf } = setup();
    const handle = await handleOf(1, "1.1");
    expect(labelsOf(await handles(handle, handle))).toEqual(["1.1"]);
  });

  it.each([
    ["another Figure has come to its index", { figures: [{ ...FERRY, caption: "The last ferry." }] }],
    ["no Figure is at its index any more", { figures: [] }],
  ])("refuses a Handle when %s", async (_, figures) => {
    const handle = await setup().handleOf(1, "1.1");
    const { handles, server } = setup({ figures });
    expect(await handles(handle)).toEqual({
      ok: false,
      error: { code: "invalid_handle", reason: "changed", handle, libraryId: "My_Books" },
    });
    expect(server.downloads).toEqual([]);
  });

  it.each(["", "1.1", "My_Books/1/pdf/0", "My_Books/one/pdf/0/ab12", "My_Books/1/mobi/0/ab12"])(
    "refuses %j, which is no Handle of a Figure, and reads nothing",
    async (handle) => {
      const { handles, texts } = setup();
      expect(await handles(handle)).toEqual({
        ok: false,
        error: { code: "invalid_handle", reason: "unreadable", handle },
      });
      expect(texts.requests).toEqual([]);
    },
  );

  it("refuses the Handles of two Libraries, as a result names one", async () => {
    const { handles, handleOf } = setup();
    expect(await handles(await handleOf(1, "1.1"), await handleOf(1, "1.1", "Work"))).toEqual({
      ok: false,
      error: { code: "invalid_input", reason: "handles_of_two_libraries" },
    });
  });
});

describe("getFigures, the size of an image", () => {
  it.each([
    ["standard", 1024],
    ["high", 1568],
  ] as const)("is at most, with detail %s, %d pixels on its longest side", async (detail, side) => {
    const { get, pdfs, converter } = setup();
    await get({ named: { by: "pages", id: 1, pages: [1] }, detail });
    expect([pdfs.drawn[0]?.longestSide, converter.sides]).toEqual([side, [side]]);
  });

  it("gets smaller until the image fits", async () => {
    const { pages, converter } = setup({ bytesAt: (side) => (side > 512 ? 1_500_001 : 1_500_000) });
    expect(shown(await pages(1)).figures[0]?.image.bytes).toHaveLength(1_500_000);
    expect(converter.sides).toEqual([1024, 768, 512]);
  });

  it("counts the images of a result together, and skips one that does not fit beside the others", async () => {
    const { figures, skipped } = shown(await setup({ bytesAt: () => 700_000 }).pages(1, 2, 3));
    expect(figures).toHaveLength(2);
    expect(skipped).toEqual([
      { name: "PDF page 3, Book 1", handle: null, reason: { code: "too_large", alone: false } },
    ]);
  });

  it("says that an image does not fit even alone", async () => {
    const { figures, skipped } = shown(await setup({ bytesAt: () => 2_000_000 }).labels("1.1"));
    expect([figures, skipped.map(({ reason }) => reason)]).toEqual([[], [{ code: "too_large", alone: true }]]);
  });
});

describe("getFigures, failures", () => {
  const BROKEN = { code: "extraction_failed", retryable: false, format: "pdf", detail: "a broken image" } as const;

  it("says that this machine makes no images before it reads anything", async () => {
    const { labels, converter, texts, server } = setup();
    converter.leaveMacOs();
    expect(await labels("1.1")).toEqual({
      ok: false,
      error: { code: "image_conversion_unavailable", retryable: false },
    });
    expect([texts.requests, server.downloads]).toEqual([[], []]);
  });

  it("names a missing poppler program before it reads anything", async () => {
    const { labels, pdfs, texts } = setup();
    pdfs.uninstall("pdftoppm");
    expect(await labels("1.1")).toMatchObject({
      ok: false,
      error: { code: "converter_missing", converter: "pdftoppm" },
    });
    expect(texts.requests).toEqual([]);
  });

  it("gives the other images when one cannot be drawn, with the reason", async () => {
    const { labels, pdfs } = setup();
    pdfs.failNextWith(BROKEN);
    const found = await labels("1.1", "1.2");
    expect(labelsOf(found)).toEqual(["1.2"]);
    expect(shown(found).skipped).toMatchObject([
      { name: "Figure 1.1, Book 1, PDF page 2", reason: { code: "unread", detail: "a broken image" } },
    ]);
  });

  it("fails when no image can be drawn", async () => {
    const { labels, pdfs } = setup();
    pdfs.failNextWith(BROKEN, { ...BROKEN, detail: "another one" });
    expect(await labels("1.1", "1.2")).toEqual({ ok: false, error: { ...BROKEN, libraryId: "My_Books" } });
  });

  it("passes on why a Book has no Figures to name by label", async () => {
    const { labels, texts } = setup();
    texts.failWith({ code: "no_text_layer", retryable: false, format: "pdf", reason: "a scan" });
    expect(await labels("1.1")).toMatchObject({ ok: false, error: { code: "no_text_layer", libraryId: "My_Books" } });
  });

  it.each([
    { by: "labels", id: 3, labels: ["1.1"] },
    { by: "pages", id: 3, pages: [1] },
  ] as const)("names the Formats of a Book with no PDF, asked $by", async (named) => {
    expect(await setup().get({ named })).toEqual({
      ok: false,
      error: {
        code: "format_not_found",
        reason: "book_without_pdf",
        bookId: 3,
        formats: ["EPUB"],
        libraryId: "My_Books",
      },
    });
  });

  it("refuses a Format that has no images, and reads nothing", async () => {
    const { get, texts } = setup();
    expect(await get({ named: { by: "labels", id: 1, labels: ["1.1"] }, format: "EPUB" })).toEqual({
      ok: false,
      error: { code: "format_not_found", reason: "format_without_figures", format: "EPUB" },
    });
    expect(texts.requests).toEqual([]);
  });

  it.each([
    { by: "labels", id: 99, labels: ["1.1"] },
    { by: "pages", id: 99, pages: [1] },
  ] as const)("names the Library a missing Book was looked for in, asked $by", async (named) => {
    expect(await setup().get({ named })).toMatchObject({
      ok: false,
      error: { code: "book_not_found", libraryId: "My_Books" },
    });
  });

  it("names the Libraries served for one it does not know", async () => {
    const request = { named: { by: "pages", id: 1, pages: [1] }, library: "Nope" } as const;
    expect(await setup().get(request)).toMatchObject({
      ok: false,
      error: { code: "library_not_found", known: ["My_Books", "Work"] },
    });
  });

  it("stops when the call is cancelled, and hands its signal on", async () => {
    const { get, texts } = setup();
    const { signal } = new AbortController();
    await get({ named: { by: "labels", id: 1, labels: ["1.1"] }, signal });
    expect(texts.requests.every((request) => request.signal === signal)).toBe(true);
    const cancelled = await get({ named: { by: "pages", id: 1, pages: [1] }, signal: AbortSignal.abort() });
    expect(cancelled.ok).toBe(false);
  });
});

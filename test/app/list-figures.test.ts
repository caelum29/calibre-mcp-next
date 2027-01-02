// Use-case seam (#966): the Figures of one Book a page at a time, with their Handles, sections and pages, narrowed by
// start and end, bounded by the result budget, and the Cursor that continues the list. Over in-memory fakes.
import { describe, expect, it } from "vitest";
import { createLibraryResolver } from "../../src/app/library-resolver.js";
import { listFigures, type ListFiguresRequest } from "../../src/app/list-figures.js";
import type { Figure } from "../../src/domain/figures/book-figures.js";
import type { FigureList } from "../../src/domain/figures/figure-list.js";
import type { Result } from "../../src/domain/kernel/result.js";
import { encodeReadCursor } from "../../src/domain/reading/read-cursor.js";
import { aBook, aLibrary } from "../fakes/builders.js";
import { FakeBookTextSource } from "../fakes/fake-book-text-source.js";
import { FakeContentServer } from "../fakes/fake-content-server.js";
import { FakeFigureInventorySource, type FakeInventory } from "../fakes/fake-figure-inventory-source.js";

const myBooks = aLibrary({ id: "My_Books", name: "My Books" });
const work = aLibrary({ id: "Work", name: "Work" });
const UUID = "5f6c1c4e-8a0b-4c63-9d39-2f6a0d1e7b11";

// page 1 before any section, page 2 the chapter on ferries, page 3 the one on harbours
const TEXT = [
  "A word before it all.\n",
  "Ferries\nFigure 1.1. The first ferry.\nFigure 1.2. A lantern.\n",
  "Harbours\nFigure 2.1. The pier at noon.\n",
]
  .map((page) => `${page}\f`)
  .join("");
const pdfOutline = [
  { title: "Ferries", level: 1, page: 2 },
  { title: "Harbours", level: 1, page: 3 },
];
const PDF = { text: TEXT, outlineSources: { pdfOutline } };
const at = (words: string): number => TEXT.indexOf(words);

const FERRY = { index: 0, page: 2, label: "1.1", caption: "The first ferry.", offset: at("Figure 1.1") };
const LANTERN = { index: 2, page: 2, label: "1.2", caption: "A lantern.", offset: at("Figure 1.2") };
// its Caption is lost in the Book text
const ROPE = { index: 3, page: 2, label: "1.3", caption: "A coil of rope." };
const PIER = { index: 5, page: 3, label: "2.1", caption: "The pier at noon.", offset: at("Figure 2.1") };
const FIGURES: FakeInventory = { figures: [FERRY, LANTERN, ROPE, PIER], uncaptioned: 2 };

const FERRIES = { label: ["Ferries"], start: at("Ferries"), end: at("Harbours"), index: 0 };
const HARBOURS = { label: ["Harbours"], start: at("Harbours"), end: TEXT.length, index: 1 };

function setup(figures: FakeInventory = FIGURES) {
  const server = new FakeContentServer({
    info: { libraries: [myBooks, work], defaultLibraryId: myBooks.id },
    books: { [myBooks.id]: [aBook({ id: 1, uuid: UUID })] },
  });
  const texts = new FakeBookTextSource({
    "My_Books/1": { epub: "An EPUB of the same Book.", pdf: PDF },
    "My_Books/2": { pdf: PDF },
    "My_Books/3": { epub: "No PDF here.", mobi: "Nor here." },
    "Work/1": { pdf: PDF },
  });
  const inventories = new FakeFigureInventorySource(texts, {
    "My_Books/1": figures,
    "My_Books/2": figures,
    "Work/1": figures,
  });
  const list = (request: Partial<ListFiguresRequest> = {}) =>
    listFigures({ libraries: createLibraryResolver({ server }), texts, inventories }, { id: 1, limit: 30, ...request });
  return { texts, inventories, list };
}

const page = (result: Result<FigureList, unknown>): FigureList => {
  if (!result.ok) throw new Error(`expected a page, got ${JSON.stringify(result.error)}`);
  return result.value;
};

const labels = ({ figures }: FigureList): string[] => figures.map((f) => f.label);

describe("listFigures", () => {
  it("gives each Figure its label, Caption, section, page, offset and Handle, in document order", async () => {
    const { list } = setup();
    const handle = expect.any(String) as unknown;
    expect(page(await list())).toEqual({
      libraryId: "My_Books",
      bookId: 1,
      format: "pdf",
      range: {},
      total: 4,
      withoutPlace: null,
      uncaptioned: 2,
      first: 1,
      figures: [
        { handle, label: "1.1", caption: FERRY.caption, offset: FERRY.offset, section: FERRIES, pageLabel: 2 },
        { handle, label: "1.2", caption: LANTERN.caption, offset: LANTERN.offset, section: FERRIES, pageLabel: 2 },
        { handle, label: "1.3", caption: ROPE.caption, offset: null, section: null, pageLabel: 2 },
        { handle, label: "2.1", caption: PIER.caption, offset: PIER.offset, section: HARBOURS, pageLabel: 3 },
      ],
      nextCursor: null,
    });
  });

  it("says how many images have no Caption in a Book with no Figure", async () => {
    const { list } = setup({ figures: [], uncaptioned: 7 });
    expect(page(await list())).toMatchObject({ total: 0, uncaptioned: 7, first: 0, figures: [], nextCursor: null });
  });

  it("takes the Book by uuid", async () => {
    const { list } = setup();
    expect(page(await list({ id: `uuid:${UUID}` }))).toMatchObject({ bookId: 1, total: 4 });
  });

  it("gives no section for an inventory of another Book text, whose offsets point elsewhere", async () => {
    const { list, inventories } = setup();
    inventories.ofAnotherText();
    expect(page(await list()).figures.map((f) => [f.section, f.pageLabel])).toEqual([
      [null, 2],
      [null, 2],
      [null, 2],
      [null, 3],
    ]);
  });
});

/** The Handle of a Book's only Figure. */
async function handleOf(figure: Partial<Figure>, request: Partial<ListFiguresRequest> = {}): Promise<string> {
  const { list } = setup({ figures: [{ ...LANTERN, ...figure }] });
  return page(await list(request)).figures[0]?.handle ?? "";
}

describe("listFigures, the Handle", () => {
  it("names the Library, the Book, the Format and the Figure index, with a check value", async () => {
    expect(await handleOf({})).toMatch(/^My_Books\/1\/pdf\/2\/[0-9a-f]{1,8}$/);
    expect(await handleOf({}, { library: "Work" })).toMatch(/^Work\/1\/pdf\/2\//);
  });

  it("stays the same while the label, page and Caption do, and changes with any of them", async () => {
    const same = await handleOf({});
    expect(await handleOf({ offset: 3 })).toBe(same);
    const others = [
      await handleOf({ label: "1.4" }),
      await handleOf({ page: 3 }),
      await handleOf({ caption: "Oars." }),
    ];
    expect(new Set([same, ...others]).size).toBe(4);
  });

  it("checks the whole Caption, also the part a list cuts", async () => {
    const long = "A lantern on the pier. ".repeat(20);
    expect(await handleOf({ caption: `${long}One.` })).not.toBe(await handleOf({ caption: `${long}Two.` }));
  });
});

describe("listFigures, start and end", () => {
  it("lists the Figures of a section by its offsets, and says how many have no place", async () => {
    const { list } = setup();
    const found = page(await list({ start: FERRIES.start, end: FERRIES.end }));
    expect(found).toMatchObject({ total: 2, withoutPlace: 1, uncaptioned: 2 });
    expect(found.range).toEqual({ start: FERRIES.start, end: FERRIES.end });
    expect(labels(found)).toEqual(["1.1", "1.2"]);
  });

  it("takes a Figure at start and leaves out one at end", async () => {
    const { list } = setup();
    expect(labels(page(await list({ start: FERRY.offset, end: LANTERN.offset })))).toEqual(["1.1"]);
  });

  it("narrows by start alone, a start of 0 too, and by end alone", async () => {
    const { list } = setup();
    expect(labels(page(await list({ start: LANTERN.offset })))).toEqual(["1.2", "2.1"]);
    expect(page(await list({ start: 0 }))).toMatchObject({ total: 3, withoutPlace: 1 });
    expect(labels(page(await list({ end: LANTERN.offset })))).toEqual(["1.1"]);
  });

  it("counts 0 without a place when every Figure has one", async () => {
    const { list } = setup({ figures: [FERRY, PIER] });
    expect(page(await list({ start: 0 })).withoutPlace).toBe(0);
  });
});

describe("listFigures pages", () => {
  it("gives the next `limit` Figures from the cursor of the page before, and ends with a null one", async () => {
    const { list } = setup();
    const first = page(await list({ limit: 3 }));
    expect([labels(first), first.first, first.total]).toEqual([["1.1", "1.2", "1.3"], 1, 4]);
    const last = page(await list({ limit: 3, cursor: first.nextCursor ?? "" }));
    expect([labels(last), last.first, last.total, last.nextCursor]).toEqual([["2.1"], 4, 4, null]);
  });

  it("takes an omitted Library, Format, start and end from the cursor", async () => {
    const { list } = setup();
    const range = { start: FERRIES.start, end: HARBOURS.end };
    const first = page(await list({ library: "Work", ...range, limit: 1 }));
    const second = page(await list({ cursor: first.nextCursor ?? "" }));
    expect(second).toMatchObject({ libraryId: "Work", format: "pdf", range, total: 3, withoutPlace: 1, first: 2 });
    expect(labels(second)).toEqual(["1.2", "2.1"]);
  });

  it("accepts a cursor with everything it holds repeated", async () => {
    const { list } = setup();
    const same = { library: "My Books", format: "PDF", start: 0, end: TEXT.length };
    const first = page(await list({ ...same, limit: 1 }));
    expect(labels(page(await list({ ...same, cursor: first.nextCursor ?? "" })))).toEqual(["1.2", "2.1"]);
  });

  it.each<[string, Partial<ListFiguresRequest>]>([
    ["another Book", { id: 2 }],
    ["another Library", { library: "Work" }],
    ["another Format", { format: "epub" }],
    ["another start", { start: 1 }],
    ["another end", { end: 50 }],
  ])("refuses a cursor passed with %s as other_list, naming no Library", async (_, other) => {
    const { list } = setup();
    const { nextCursor } = page(await list({ limit: 1, start: 0 }));
    expect(await list({ ...other, cursor: nextCursor ?? "" })).toEqual({
      ok: false,
      error: { code: "invalid_cursor", reason: "other_list" },
    });
  });

  it("refuses a start given beside the cursor of a whole list", async () => {
    const { list } = setup();
    const { nextCursor } = page(await list({ limit: 1 }));
    expect(await list({ start: 0, cursor: nextCursor ?? "" })).toEqual({
      ok: false,
      error: { code: "invalid_cursor", reason: "other_list" },
    });
  });

  it.each(["", "not-a-cursor", "eyJ2IjoxfQ"])("refuses a cursor this server did not issue (%j)", async (cursor) => {
    const { list } = setup();
    expect(await list({ cursor })).toEqual({ ok: false, error: { code: "invalid_cursor", reason: "unreadable" } });
  });

  it("names the tool whose cursor it was given", async () => {
    const { list } = setup();
    const cursor = encodeReadCursor({ libraryId: "My_Books", bookId: 1, format: "pdf", textLength: 90, offset: 9 });
    expect(await list({ cursor })).toEqual({
      ok: false,
      error: { code: "invalid_cursor", reason: "other_tool", tool: "calibre_read_book" },
    });
  });

  it("refuses a cursor once the file is replaced, also by one whose text has the same length", async () => {
    const { list, texts } = setup();
    const { nextCursor } = page(await list({ limit: 1 }));
    texts.setText({ libraryId: "My_Books", bookId: 1, format: "pdf" }, TEXT.replace("noon", "dusk"));
    expect(await list({ cursor: nextCursor ?? "" })).toEqual({
      ok: false,
      error: { code: "invalid_cursor", reason: "text_changed" },
    });
  });

  it("refuses a cursor once the Book has no PDF", async () => {
    const { list, texts } = setup();
    const { nextCursor } = page(await list({ limit: 1 }));
    texts.failWith({ code: "format_not_found", bookId: 1, format: "pdf", formats: ["EPUB"] });
    expect(await list({ cursor: nextCursor ?? "" })).toEqual({
      ok: false,
      error: { code: "invalid_cursor", reason: "text_changed" },
    });
  });
});

describe("listFigures, the result budget", () => {
  const LONG = "A very long Caption about the harbour and its boats. ".repeat(30);
  const many: FakeInventory = {
    figures: Array.from({ length: 100 }, (_, i) => ({ ...FERRY, index: i, label: `1.${i}`, caption: LONG })),
  };

  it("cuts a long Caption with an ellipsis", async () => {
    const { list } = setup(many);
    const caption = page(await list({ limit: 1 })).figures[0]?.caption ?? "";
    expect(caption.endsWith("…")).toBe(true);
    expect(LONG.startsWith(caption.slice(0, -1))).toBe(true);
    expect(caption.length).toBeLessThan(400);
  });

  it("ends a page before its limit, and the cursors still reach every Figure once", async () => {
    const { list } = setup(many);
    const seen: string[] = [];
    let cursor: string | null | undefined;
    let pages = 0;
    for (; cursor !== null && pages < 50; pages++) {
      const found = page(await list({ limit: 100, cursor }));
      seen.push(...labels(found));
      cursor = found.nextCursor;
    }
    expect(pages).toBeGreaterThan(1);
    expect(pages).toBeLessThan(20);
    expect(seen).toEqual(many.figures.map((f) => f.label));
  });
});

describe("listFigures, the Format", () => {
  it.each([undefined, "", "PDF"])("reads the PDF for format %j, though the Book has an EPUB", async (format) => {
    const { list, texts } = setup();
    expect(page(await list({ format })).format).toBe("pdf");
    expect(new Set(texts.requests.map((r) => r.format))).toEqual(new Set(["pdf"]));
  });

  it("refuses a Format that has no Figures to list, and reads nothing", async () => {
    const { list, texts } = setup();
    expect(await list({ format: "EPUB" })).toEqual({
      ok: false,
      error: { code: "format_not_found", reason: "format_without_figures", format: "EPUB" },
    });
    expect(texts.requests).toEqual([]);
  });

  it("names the Formats of a Book with no PDF", async () => {
    const { list } = setup();
    expect(await list({ id: 3 })).toEqual({
      ok: false,
      error: {
        code: "format_not_found",
        reason: "book_without_pdf",
        bookId: 3,
        formats: ["EPUB", "MOBI"],
        libraryId: "My_Books",
      },
    });
  });
});

describe("listFigures, failures", () => {
  it("passes on why the PDF has no text", async () => {
    const { list, texts } = setup();
    texts.failWith({ code: "no_text_layer", retryable: false, format: "pdf", reason: "a scan" });
    expect(await list()).toMatchObject({ ok: false, error: { code: "no_text_layer", libraryId: "My_Books" } });
  });

  it("names the missing program when the images cannot be listed", async () => {
    const { list, inventories } = setup();
    inventories.failWith({ code: "converter_missing", retryable: false, format: "pdf", converter: "pdfimages" });
    expect(await list()).toMatchObject({
      ok: false,
      error: { code: "converter_missing", converter: "pdfimages", libraryId: "My_Books" },
    });
  });

  it("names the Library a missing Book was looked for in, and the Libraries served for one it does not know", async () => {
    const { list } = setup();
    expect(await list({ id: 99 })).toMatchObject({
      ok: false,
      error: { code: "book_not_found", libraryId: "My_Books" },
    });
    expect(await list({ library: "Nope" })).toMatchObject({
      ok: false,
      error: { code: "library_not_found", known: ["My_Books", "Work"] },
    });
  });

  it("hands the call's signal to the reads", async () => {
    const { list, texts } = setup();
    const { signal } = new AbortController();
    await list({ signal });
    expect(texts.requests.every((r) => r.signal === signal)).toBe(true);
    expect(texts.requests.length).toBeGreaterThan(0);
  });
});

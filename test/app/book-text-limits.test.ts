// Use-case seam (#961, ADR-0063): the time limit each kind of Book text read gives the download, the converter, the
// PDF outline and the Figures, and what a page whose end passed leaves behind. Over the in-memory fakes, with a
// clock the test drives.
import { describe, expect, it } from "vitest";
import { createBookTextSource } from "../../src/app/book-text.js";
import type { OutlineSourceReader, OutlineStop } from "../../src/app/ports/converters.js";
import type { BookTextRead } from "../../src/domain/book-text/read-limits.js";
import { err, ok } from "../../src/domain/kernel/result.js";
import { aBook, aLibrary } from "../fakes/builders.js";
import { FakeContentServer, formatFileKey } from "../fakes/fake-content-server.js";
import { FakeFigureSourceReader } from "../fakes/fake-figure-source-reader.js";
import { FakeOutlineSourceReader } from "../fakes/fake-outline-source-reader.js";
import { FakeTextExtractor } from "../fakes/fake-text-extractor.js";
import { InMemoryTextCache } from "../fakes/in-memory-text-cache.js";
import { ManualClock } from "../fakes/manual-clock.js";
import { SOME_STAMP, stamped } from "../fakes/text-identity.js";
import { PAGE_OF_PROSE } from "../fixtures/books/text.js";

// a request cannot express a mix of the kinds: `pnpm typecheck` fails when one of these compiles
// @ts-expect-error a page has a moment it ends, not a length for the conversion
({ kind: "page", endsAt: 1, conversionMs: 1 }) satisfies BookTextRead;
// @ts-expect-error a build has no moment it ends
({ kind: "build", conversionMs: 1, endsAt: 1 }) satisfies BookTextRead;
// @ts-expect-error a call takes no limit of its own
({ kind: "call", endsAt: 1 }) satisfies BookTextRead;

const shelf = aLibrary({ id: "Shelf" });
/** What the manual clock starts at. */
const START = 1_000_000;
const FOUND = { pdfOutline: [{ title: "Arrival", page: 1, level: 1 }] };
const timedOut = (seconds: number) => err({ code: "conversion_timeout", retryable: true, format: "pdf", seconds });

/** How long each step of a read takes on the test's clock, and what the Outline read answers. */
interface Steps {
  downloadMs?: number;
  conversionMs?: number;
  outlineMs?: number;
  outline?: ReturnType<OutlineSourceReader["read"]>;
}

function setup(steps: Steps = {}) {
  const book = aBook(stamped("PDF"));
  const server = new FakeContentServer({
    info: { libraries: [shelf], defaultLibraryId: shelf.id },
    books: { [shelf.id]: [book] },
    files: { [formatFileKey(shelf.id, book.id, "pdf")]: new TextEncoder().encode(PAGE_OF_PROSE) },
  });
  const clock = new ManualClock();
  const slow: Pick<FakeContentServer, "book" | "formatFile"> = {
    book: (libraryId, id) => server.book(libraryId, id),
    async formatFile(file, limits) {
      const downloaded = await server.formatFile(file, limits);
      clock.advance(steps.downloadMs ?? 0);
      return downloaded;
    },
  };
  const extractor = new FakeTextExtractor(() => {
    clock.advance(steps.conversionMs ?? 0);
    return ok({ text: PAGE_OF_PROSE, converter: "pdftotext" });
  });
  const stops: (OutlineStop | undefined)[] = [];
  const reader: OutlineSourceReader = {
    read(_file, _text, stop) {
      stops.push(stop);
      clock.advance(steps.outlineMs ?? 0);
      return steps.outline ?? Promise.resolve(ok(FOUND));
    },
  };
  const figures = new FakeFigureSourceReader();
  const cache = new InMemoryTextCache();
  const source = createBookTextSource({ clock, server: slow, extractor, reader, figures, cache });
  const request = { libraryId: shelf.id, bookId: book.id };
  const read = (kind?: BookTextRead) => source.bookText({ ...request, read: kind });
  const stored = () => cache.get({ ...request, format: "pdf", madeFrom: SOME_STAMP });
  return { server, extractor, figures, stops, read, stored };
}

const page = (leftMs: number): BookTextRead => ({ kind: "page", endsAt: START + leftMs });
const build: BookTextRead = { kind: "build", conversionMs: 600_000 };

describe("BookTextSource, a request that names no kind", () => {
  it.each([
    ["none", undefined],
    ["call", { kind: "call" } as const],
  ])("is a tool call's read (%s): 45 s for the download, the converter's own limit", async (_, kind) => {
    const { server, extractor, figures, stops, read } = setup();
    await read(kind);
    expect(server.downloadLimits.map(({ endsAt }) => endsAt)).toEqual([START + 45_000]);
    expect([extractor.bounds, stops, figures.reads[0]?.totalMs]).toEqual([[undefined], [undefined], 20_000]);
  });
});

describe("BookTextSource, a cached text", () => {
  it("is answered for a page whose end has passed", async () => {
    const { server, read } = setup();
    await read();
    expect(await read(page(-1))).toMatchObject({ ok: true, value: { text: PAGE_OF_PROSE } });
    expect(server.downloads).toHaveLength(1);
  });
});

describe("BookTextSource, one Book of a page", () => {
  it("gives the download the page's end", async () => {
    const { server, read } = setup();
    await read(page(30_000));
    expect(server.downloadLimits.map(({ endsAt }) => endsAt)).toEqual([START + 30_000]);
  });

  it.each([
    { what: "at most what is left of the page after the download", leftMs: 100_000, timeoutMs: 70_000 },
    { what: "no more than a tool call's 120 s", leftMs: 500_000, timeoutMs: 120_000 },
  ])("gives the converter $what", async ({ leftMs, timeoutMs }) => {
    const { extractor, read } = setup({ downloadMs: 30_000 });
    await read(page(leftMs));
    expect(extractor.bounds).toEqual([{ timeoutMs }]);
  });

  it("gives the PDF outline and the Figures what is left of the page", async () => {
    const { figures, stops, read } = setup({ downloadMs: 2000, conversionMs: 3000 });
    await read(page(17_000));
    expect(stops).toEqual([{ signal: undefined, pageLeftMs: 12_000 }]);
    expect(figures.reads[0]?.totalMs).toBe(12_000);
  });

  it("starts no download and no converter once its end has passed", async () => {
    const { server, extractor, read } = setup();
    expect(await read(page(0))).toEqual(timedOut(0));
    expect([server.downloads, extractor.calls]).toEqual([[], []]);
  });

  it("starts no converter when its end passed during the download", async () => {
    const { extractor, read, stored } = setup({ downloadMs: 10_000 });
    expect(await read(page(10_000))).toEqual(timedOut(0));
    expect([extractor.calls, await stored()]).toEqual([[], undefined]);
  });

  it("fails and caches nothing when its end passed during the conversion", async () => {
    const { stops, read, stored } = setup({ conversionMs: 10_000 });
    expect(await read(page(10_000))).toEqual(timedOut(10));
    expect([stops, await stored()]).toEqual([[], undefined]);
  });

  it("fails and caches nothing when its end passed during the outline", async () => {
    const { read, stored } = setup({ outlineMs: 10_000 });
    expect(await read(page(10_000))).toEqual(timedOut(10));
    expect(await stored()).toBeUndefined();
  });

  it("names the conversion's seconds when the outline was cut short, and caches nothing", async () => {
    const cut = { code: "conversion_timeout", retryable: true, format: "pdf", seconds: 7 } as const;
    const { read, stored } = setup({ outline: Promise.resolve(err(cut)) });
    expect(await read(page(15_000))).toEqual(timedOut(15));
    expect(await stored()).toBeUndefined();
  });
});

describe("BookTextSource, a cancelled call whose page has ended", () => {
  it("is aborted, not out of time", async () => {
    const book = aBook(stamped("PDF"));
    const source = createBookTextSource({
      clock: new ManualClock(),
      server: new FakeContentServer({
        info: { libraries: [shelf], defaultLibraryId: shelf.id },
        books: { [shelf.id]: [book] },
      }),
      extractor: new FakeTextExtractor(),
      reader: new FakeOutlineSourceReader(),
      figures: new FakeFigureSourceReader(),
      cache: new InMemoryTextCache(),
    });
    const request = { libraryId: shelf.id, bookId: book.id, read: page(0), signal: AbortSignal.abort() };
    expect(await source.bookText(request)).toEqual(err({ code: "conversion_aborted", retryable: true, format: "pdf" }));
  });
});

describe("BookTextSource, one Book of a build", () => {
  it("gives the download no end, the converter the given length and the outline no page", async () => {
    const { server, extractor, figures, stops, read } = setup({ downloadMs: 300_000 });
    await read(build);
    expect(server.downloadLimits.map(({ endsAt }) => endsAt)).toEqual([undefined]);
    expect([extractor.bounds, stops, figures.reads[0]?.totalMs]).toEqual([
      [{ timeoutMs: 600_000 }],
      [undefined],
      20_000,
    ]);
  });
});

describe("BookTextSource, an outline that used up its own 20 s", () => {
  it.each([
    ["call", undefined],
    ["page", page(300_000)],
    ["build", build],
  ])("is cached as no Outline sources (%s)", async (_, kind) => {
    const { read, stored } = setup({ outlineMs: 20_000, outline: Promise.resolve(ok({})) });
    expect(await read(kind)).toMatchObject({ ok: true, value: { outlineSources: {} } });
    expect((await stored())?.outlineSources).toEqual({});
  });
});

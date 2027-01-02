// What a run over an Index stores of each Book, what it does when a part of a Book cannot be read or embedded, and when
// it does not begin or ends early. The order of the Books and a second run are in advance-index.test.ts.
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createAdvanceIndex, type AdvanceIndexPorts, type AdvanceIndexRequest } from "../../src/app/advance-index.js";
import type { BookTextSource } from "../../src/app/ports/book-text.js";
import type { Embedder, PassageEmbedder } from "../../src/app/ports/embedder.js";
import type { IndexedBook } from "../../src/app/ports/index-store.js";
import { createLibraryResolver } from "../../src/app/library-resolver.js";
import { conversionAborted } from "../../src/domain/book-text/extraction-error.js";
import { TEXT_RULES_VERSION } from "../../src/domain/book-text/text-identity.js";
import { FIGURE_RULES_VERSION, type Figure } from "../../src/domain/figures/book-figures.js";
import type { IndexRunEvent } from "../../src/domain/index-run/index-run.js";
import { CHUNK_RULES_VERSION } from "../../src/domain/index-text/rules-version.js";
import { err, ok } from "../../src/domain/kernel/result.js";
import { OUTLINE_RULES_VERSION } from "../../src/domain/outline/rules-version.js";
import { aBook } from "../fakes/builders.js";
import { FakeBookTextSource } from "../fakes/fake-book-text-source.js";
import { FakeContentServer } from "../fakes/fake-content-server.js";
import { FakeFigureInventorySource } from "../fakes/fake-figure-inventory-source.js";
import { hashEmbedder, hashVector } from "../fakes/hash-embedder.js";
import { memoryIndexStore, stemmer, valueOf } from "../fakes/indexed-books.js";
import { ManualClock } from "../fakes/manual-clock.js";
import { SOME_STAMP } from "../fakes/text-identity.js";

const LIB = "Test_Lib";
const LAMPS = `The keeper climbs the tower.

Figure 1. The lamp

Whale oil burns bright in the lamp.`;
const TIDES = "The tide turns twice in a day.";
const LAMP: Figure = { index: 0, page: 1, label: "1", caption: "The lamp", offset: LAMPS.indexOf("Figure") };

const newer = aBook({
  id: 2,
  title: "Lamps",
  authors: ["Ann Keeper", "Bo Ray"],
  formats: ["PDF"],
  tags: ["sea"],
  comments: "<p>All about wicks.</p>",
  published: "1987-05-04T00:00:00+00:00",
  lastModified: "2026-03-01T00:00:00+00:00",
  added: "2026-02-01T00:00:00+00:00",
});
const older = aBook({ id: 1, title: "Tides", added: "2026-01-01T00:00:00+00:00" });

let index: ReturnType<typeof memoryIndexStore>;
let server: FakeContentServer;
let texts: FakeBookTextSource;
let inventories: FakeFigureInventorySource;
let clock: ManualClock;
let written: IndexedBook[];

const serving = (ids: string[]) =>
  new FakeContentServer({
    info: { libraries: ids.map((id) => ({ id, name: id })), defaultLibraryId: LIB },
    books: { [LIB]: [newer, older] },
  });

beforeEach(() => {
  index = memoryIndexStore();
  server = serving([LIB]);
  texts = new FakeBookTextSource({ [`${LIB}/1`]: { epub: TIDES }, [`${LIB}/2`]: { pdf: LAMPS } });
  inventories = new FakeFigureInventorySource(texts, { [`${LIB}/2`]: { figures: [LAMP] } });
  clock = new ManualClock();
  written = [];
});
afterEach(() => index.close());

function run(request: Partial<AdvanceIndexRequest> = {}, over: Partial<AdvanceIndexPorts> = {}) {
  const ports: AdvanceIndexPorts = {
    server,
    libraries: createLibraryResolver({ server, settings: { library: LIB } }),
    texts,
    inventories,
    embedder: hashEmbedder,
    stemmer,
    indexed: index,
    writer: {
      claim: (libraryId, asked) => {
        const claim = index.claim(libraryId, asked);
        if (!claim.ok) return claim;
        const keep = (book: IndexedBook) => {
          written.push(book);
          return claim.value.replaceBook(book);
        };
        return ok({ ...claim.value, replaceBook: keep });
      },
    },
    clock,
    ...over,
  };
  return createAdvanceIndex(ports)({ purpose: "write", writer: "index build", ...request });
}

/** The hash embedder with another `embedPassages`. */
const embedding = (embedPassages: PassageEmbedder["embedPassages"]): Embedder => ({
  ...hashEmbedder,
  forPassages: async () => {
    const passages = await hashEmbedder.forPassages();
    return passages.ok ? ok({ ...passages.value, embedPassages }) : passages;
  },
});

const markersOf = (bookId: number) =>
  written.find((book) => book.bookId === bookId)?.chunks.some(({ text }) => text.includes("[image #"));

describe("advanceIndex: one Book", () => {
  it("stores its metadata, its Format, its rules and the vector of each text", async () => {
    await run();
    const [book] = written;
    const metadataText = "Lamps\nAnn Keeper, Bo Ray\nsea\n\nAll about wicks.";
    expect(book).toMatchObject({
      bookId: 2,
      title: "Lamps",
      authors: ["Ann Keeper", "Bo Ray"],
      year: 1987,
      language: "en",
      format: "pdf",
      madeFrom: SOME_STAMP,
      versions: {
        textRules: TEXT_RULES_VERSION,
        outlineRules: OUTLINE_RULES_VERSION,
        figureRules: FIGURE_RULES_VERSION,
        chunkRules: CHUNK_RULES_VERSION,
        stems: "en:1|ru:1|uk:1",
        modelLibrary: "hash",
      },
      metadata: {
        text: metadataText,
        blurbChars: "All about wicks.".length,
        vector: hashVector(metadataText),
        lastModified: "2026-03-01T00:00:00+00:00",
      },
    });
    const [chunk] = book?.chunks ?? [];
    expect(chunk?.cleanText).toBe(LAMPS);
    expect(chunk?.vector).toEqual(hashVector(`[Lamps › Ann Keeper, Bo Ray]\n${chunk?.text}`));
    expect(chunk?.stems).toContain("lamp");
  });

  it("stores no year for a Book without a publication date", async () => {
    await run();
    expect(written[1]).toMatchObject({ bookId: 1, year: null });
  });

  it("puts the markers of its Figures into the text it searches, not into the one it shows", async () => {
    await run();
    expect(written[0]?.chunks[0]?.text).toContain('[image #0: "Figure 1. The lamp"]');
    expect(written[0]?.chunks[0]?.cleanText).not.toContain("[image #");
  });

  it("asks for the Figures of the Format it indexes, and for none of a Format without an inventory", async () => {
    const asked: unknown[] = [];
    await run({}, { inventories: { figures: (request) => (asked.push(request), inventories.figures(request)) } });
    expect(asked).toEqual([expect.objectContaining({ bookId: 2, format: "pdf", read: BUILD_READ })]);
  });

  it("indexes it without markers when this computer cannot read its Figures, and says why", async () => {
    const error = { code: "converter_missing", retryable: false, format: "pdf", converter: "pdfimages" } as const;
    inventories.failWith(error);
    const events: IndexRunEvent[] = [];
    await expect(run({ report: (event) => events.push(event) })).resolves.toMatchObject({
      value: { added: 2, skipped: [], withoutFigures: [{ bookId: 2, error }] },
    });
    expect(markersOf(2)).toBe(false);
    const indexed = events.filter(({ kind }) => kind === "indexed");
    expect(indexed).toStrictEqual([
      { kind: "indexed", bookId: 2, number: 1, of: 2, chunks: 1, figuresUnread: error },
      { kind: "indexed", bookId: 1, number: 2, of: 2, chunks: 1 },
    ]);
  });

  it("indexes it without markers when the Figures are of another text", async () => {
    inventories.ofAnotherText();
    await expect(run()).resolves.toMatchObject({ value: { added: 2 } });
    expect(markersOf(2)).toBe(false);
  });

  it("skips it when the Content Server gives no file for its Figures", async () => {
    const error = { code: "unreachable", retryable: true, url: "http://localhost:8080" } as const;
    inventories.failWith(error);
    await expect(run()).resolves.toMatchObject({ value: { added: 1, skipped: [{ bookId: 2, error }] } });
  });

  it("gives its conversion ten minutes", async () => {
    await run();
    expect(texts.requests[0]).toMatchObject({ bookId: 2, read: BUILD_READ });
  });

  it("skips a Book that left the Library meanwhile", async () => {
    const gone: AdvanceIndexPorts["server"] = {
      book: async (libraryId, id) => (id === 2 ? ok(undefined) : server.book(libraryId, id)),
      search: (...args) => server.search(...args),
      searchTerms: (...args) => server.searchTerms(...args),
    };
    await expect(run({}, { server: gone })).resolves.toMatchObject({
      value: { added: 1, skipped: [{ bookId: 2, error: { code: "book_not_found", id: "2" } }] },
    });
  });

  it("skips a Book whose record cannot be read", async () => {
    const error = { code: "server_error", retryable: true, url: "http://localhost:8080", status: 500 } as const;
    const broken: AdvanceIndexPorts["server"] = {
      book: async (libraryId, id) => (id === 2 ? err(error) : server.book(libraryId, id)),
      search: (...args) => server.search(...args),
      searchTerms: (...args) => server.searchTerms(...args),
    };
    await expect(run({}, { server: broken })).resolves.toMatchObject({
      value: { added: 1, skipped: [{ bookId: 2, error }] },
    });
  });

  it.each([
    ["a Chunk", (text: string) => text.startsWith("[Lamps")],
    ["the metadata", (text: string) => text.startsWith("Lamps")],
  ])("skips a Book the model fails on, at %s", async (_what, isBad) => {
    const error = { code: "models_unusable", path: "/models/e5", reason: "no" } as const;
    const embedder = embedding(async (all) => (all.some(isBad) ? err(error) : ok(all.map(hashVector))));
    await expect(run({}, { embedder })).resolves.toMatchObject({
      value: { added: 1, skipped: [{ bookId: 2, error }] },
    });
  });
});

const BUILD_READ = { kind: "build", conversionMs: 600_000 };

describe("advanceIndex: a run that does not begin", () => {
  it("names the Libraries when several are served and a build names none", async () => {
    server = serving([LIB, "Other"]);
    await expect(run()).resolves.toEqual({
      ok: false,
      error: { code: "library_not_found", reason: "write_needs_library", libraryId: null, known: [LIB, "Other"] },
    });
  });

  it("takes the Default Library for a read", async () => {
    server = serving(["Other", LIB]);
    await expect(run({ purpose: "read" })).resolves.toMatchObject({ value: { libraryId: LIB, added: 2 } });
  });

  it("says which model files are missing, and makes no Index", async () => {
    const error = { code: "models_missing" as const, paths: ["/models/e5/config.json"] };
    const embedder: Embedder = { ...hashEmbedder, forPassages: async () => err(error) };
    await expect(run({}, { embedder })).resolves.toEqual({ ok: false, error });
    expect(server.searches).toEqual([]);
  });

  it("hands on why an expression is refused", async () => {
    const error = { code: "invalid_query", retryable: false, url: "http://x", query: "(a", reason: "no" } as const;
    server.failSearchWith(error);
    await expect(run({ selection: { within: "(a" } })).resolves.toEqual({ ok: false, error });
  });

  it("names the writer that holds the claim", async () => {
    const other = valueOf(index.claim(LIB, { writer: "another build", booksTotal: 9 }));
    await expect(run()).resolves.toMatchObject({ ok: false, error: { code: "index_busy" } });
    other.release();
  });

  it("hands on why the Index cannot be read", async () => {
    const error = { code: "index_damaged", file: "/x.sqlite", reason: "no" } as const;
    await expect(run({}, { indexed: { bookIds: () => err(error) } })).resolves.toEqual({ ok: false, error });
  });

  it("claims nothing when no Book is left", async () => {
    await run();
    const claims: unknown[] = [];
    const claim = (...asked: Parameters<typeof index.claim>) => (claims.push(asked), index.claim(...asked));
    await expect(run({}, { writer: { claim } })).resolves.toMatchObject({ value: { added: 0, remaining: 0 } });
    expect(claims).toEqual([]);
  });
});

describe("advanceIndex: a run that ends early", () => {
  it("stores nothing of the Book whose conversion the cancel stopped, and frees the claim", async () => {
    const aborting: BookTextSource = { bookText: async () => err(conversionAborted("pdf")) };
    await expect(run({}, { texts: aborting })).resolves.toMatchObject({
      value: { added: 0, skipped: [], remaining: 2, stopped: { code: "cancelled" } },
    });
    expect(valueOf(index.bookIds(LIB))).toEqual([]);
    valueOf(index.claim(LIB, { writer: "next", booksTotal: 1 })).release();
  });

  it("stores nothing of the Book whose Figures the cancel stopped", async () => {
    inventories.failWith(conversionAborted("pdf"));
    await expect(run()).resolves.toMatchObject({ value: { added: 0, stopped: { code: "cancelled" } } });
  });

  it("stops between two batches of the model", async () => {
    const stop = new AbortController();
    const embedder = embedding(async (all, signal) => {
      stop.abort();
      return signal?.aborted ? err({ code: "conversion_aborted" }) : ok(all.map(hashVector));
    });
    await expect(run({ signal: stop.signal }, { embedder })).resolves.toMatchObject({
      value: { added: 0, remaining: 2, stopped: { code: "cancelled" } },
    });
  });

  it("starts nothing once it was cancelled", async () => {
    await expect(run({ signal: AbortSignal.abort() })).resolves.toMatchObject({
      value: { added: 0, remaining: 2, stopped: { code: "cancelled" } },
    });
    expect(texts.requests).toEqual([]);
  });

  it("starts no Book after its end, and reads each within it", async () => {
    const endsAt = clock.now() + 40_000;
    const report = () => clock.advance(20_000);
    await expect(run({ endsAt, report })).resolves.toMatchObject({
      value: { added: 1, remaining: 1, stopped: { code: "time_up" } },
    });
    expect(texts.requests[0]).toMatchObject({ bookId: 2, read: { kind: "page", endsAt } });
  });

  it("leaves a Book that its end cut short to the next run", async () => {
    const endsAt = clock.now() + 40_000;
    const slow: BookTextSource = {
      bookText: async () => {
        clock.advance(40_000);
        return err({ code: "conversion_timeout", retryable: true, format: "pdf", seconds: 40 });
      },
    };
    await expect(run({ endsAt }, { texts: slow })).resolves.toMatchObject({
      value: { added: 0, skipped: [], remaining: 2, stopped: { code: "time_up" } },
    });
  });

  it("stops when the Index takes no more, and says why", async () => {
    const error = { code: "disk_full", folder: "/data" } as const;
    let released = 0;
    const claim = {
      replaceBook: () => err(error),
      removeBooks: () => ok(undefined),
      report: () => undefined,
      release: () => {
        released += 1;
      },
    };
    await expect(run({}, { writer: { claim: () => ok(claim) } })).resolves.toMatchObject({
      value: { added: 0, remaining: 2, stopped: error },
    });
    expect(released).toBe(1);
  });

  it("tells others how many Books it is through with, a skipped one too", async () => {
    texts = new FakeBookTextSource({ [`${LIB}/1`]: { epub: TIDES }, [`${LIB}/2`]: {} });
    const told: number[] = [];
    const claim: AdvanceIndexPorts["writer"]["claim"] = (libraryId, asked) => {
      const claimed = index.claim(libraryId, asked);
      return claimed.ok ? ok({ ...claimed.value, report: (done) => void told.push(done) }) : claimed;
    };
    await run({}, { writer: { claim } });
    expect(told).toEqual([1, 2]);
  });
});

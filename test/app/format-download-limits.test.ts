// Use-case seam (#959, ADR-0063): the end each use-case gives a Format download, 45 s for a Book text read and 25 s
// for the others, and the tool call's signal, which a cancelled call ends the whole run with. Over the in-memory fakes.
import { describe, expect, it } from "vitest";
import { createBookTextSource } from "../../src/app/book-text.js";
import { checkMetadata } from "../../src/app/check-metadata.js";
import { createFigureInventorySource } from "../../src/app/figure-inventory.js";
import { findIsbn } from "../../src/app/find-isbn.js";
import { createLibraryResolver } from "../../src/app/library-resolver.js";
import { lookupMetadata } from "../../src/app/lookup-metadata.js";
import { mergeBooks } from "../../src/app/merge-books.js";
import { aBook, aLibrary } from "../fakes/builders.js";
import { FakeContentServer, formatFileKey } from "../fakes/fake-content-server.js";
import { FakeFigureSourceReader } from "../fakes/fake-figure-source-reader.js";
import { FakeOutlineSourceReader } from "../fakes/fake-outline-source-reader.js";
import { FakeSigner } from "../fakes/fake-signer.js";
import { FakeTextExtractor } from "../fakes/fake-text-extractor.js";
import { InMemoryTextCache } from "../fakes/in-memory-text-cache.js";
import { ManualClock } from "../fakes/manual-clock.js";
import { SOME_STAMP, stamped } from "../fakes/text-identity.js";
import { PAGE_OF_PROSE } from "../fixtures/books/text.js";

const shelf = aLibrary({ id: "Shelf" });
/** What the manual clock starts at. */
const START = 1_000_000;
const aborted = { ok: false, error: { code: "conversion_aborted", retryable: true, format: "pdf" } };

/** Books 1 and 2, each a PDF with text, and every port a use-case here reads through. */
function world() {
  const books = [1, 2].map((id) => aBook({ ...stamped("PDF"), id, title: `Book ${id}` }));
  const text = new TextEncoder().encode(PAGE_OF_PROSE);
  const server = new FakeContentServer({
    info: { libraries: [shelf], defaultLibraryId: shelf.id },
    books: { [shelf.id]: books },
    files: Object.fromEntries(books.map(({ id }) => [formatFileKey(shelf.id, id, "pdf"), text])),
  });
  const extractor = new FakeTextExtractor();
  const ports = {
    server,
    extractor,
    libraries: createLibraryResolver({ server }),
    clock: new ManualClock(),
    settings: { writeEnabled: true, serverUrl: "http://localhost:8080" },
  };
  return { server, extractor, ports };
}

/** A Book text source over a {@link world}, and what its cache holds of Book 1. */
function textWorld() {
  const { server, extractor, ports } = world();
  const figures = new FakeFigureSourceReader();
  const cache = new InMemoryTextCache();
  const texts = createBookTextSource({ ...ports, reader: new FakeOutlineSourceReader(), figures, cache });
  const request = { libraryId: shelf.id, bookId: 1 };
  const key = { ...request, format: "pdf", madeFrom: SOME_STAMP };
  return { server, extractor, ports, figures, cache, texts, request, key };
}

describe("the end of a Format download", () => {
  it("is 45 s away for a Book text read", async () => {
    const { server, texts, request } = textWorld();
    await texts.bookText(request);
    expect(server.downloadLimits.map(({ endsAt }) => endsAt)).toEqual([START + 45_000]);
  });

  it("is 45 s away for the Figures of a Book text read again, the call's signal with it", async () => {
    const { server, ports, figures, cache, texts, request, key } = textWorld();
    await texts.bookText(request);
    const entry = await cache.get(key);
    if (!entry) throw new Error("the Book text is not cached");
    await cache.put(key, { ...entry, figures: undefined });
    const { signal } = new AbortController();
    await createFigureInventorySource({ ...ports, texts, figures, cache }).figures({ ...request, signal });
    expect(server.downloadLimits.at(-1)).toEqual({ endsAt: START + 45_000, signal });
    expect(server.downloadLimits).toHaveLength(2);
  });

  it("is 25 s away for calibre_find_isbn", async () => {
    const { server, ports } = world();
    await findIsbn(ports, { bookId: 1 });
    expect(server.downloadLimits.map(({ endsAt }) => endsAt)).toEqual([START + 25_000]);
  });

  it("is 25 s away for calibre_lookup_metadata", async () => {
    const { server, ports } = world();
    await lookupMetadata(ports, { bookId: 1 });
    expect(server.downloadLimits.map(({ endsAt }) => endsAt)).toEqual([START + 25_000]);
  });

  it("is 25 s from the start of each download for the no_text check", async () => {
    const { server, ports } = world();
    const extract = ports.extractor.extract.bind(ports.extractor);
    ports.extractor.extract = (...args) => {
      ports.clock.advance(4000);
      return extract(...args);
    };
    await checkMetadata(ports, { limit: 50, checks: ["no_text"] });
    expect(server.downloadLimits.map(({ endsAt }) => endsAt)).toEqual([START + 25_000, START + 29_000]);
  });

  it("is 25 s away for a Format calibre_merge_books copies, with no signal: a merge is a write under way", async () => {
    const { server, ports } = world();
    const source = aBook({ id: 3, title: "Book 1", formats: ["EPUB"] });
    const merging = new FakeContentServer({
      info: { libraries: [shelf], defaultLibraryId: shelf.id },
      books: { [shelf.id]: [aBook({ id: 1, title: "Book 1", formats: ["PDF"] }), source] },
    });
    const merge = { ...ports, server: merging, writes: merging, signer: new FakeSigner() };
    const request = { targetId: 1, sourceIds: [3] };
    const preview = await mergeBooks(merge, request);
    if (!preview.ok || preview.value.outcome !== "preview") throw new Error(JSON.stringify(preview));
    const merged = await mergeBooks(merge, {
      ...request,
      confirmation: { token: preview.value.confirmation, accepted: true },
    });
    expect(merged).toMatchObject({ ok: true, value: { outcome: "merged" } });
    expect(merging.downloadLimits).toStrictEqual([{ endsAt: START + 25_000 }]);
    expect(server.downloadLimits).toEqual([]);
  });
});

describe("a cancelled call", () => {
  it("ends a Book text read at its download, converting and caching nothing", async () => {
    const { extractor, cache, texts, request, key } = textWorld();
    const call = new AbortController();
    const read = texts.bookText({ ...request, signal: call.signal });
    call.abort();
    expect(await read).toEqual(aborted);
    expect(extractor.calls).toEqual([]);
    expect(await cache.get(key)).toBeUndefined();
  });

  it("is read again by the next call", async () => {
    const { texts, request } = textWorld();
    await texts.bookText({ ...request, signal: AbortSignal.abort() });
    expect(await texts.bookText(request)).toMatchObject({ ok: true, value: { text: PAGE_OF_PROSE } });
  });

  it("ends calibre_find_isbn at its download", async () => {
    const { extractor, ports } = world();
    expect(await findIsbn(ports, { bookId: 1, signal: AbortSignal.abort() })).toMatchObject(aborted);
    expect(extractor.calls).toEqual([]);
  });

  it("ends calibre_lookup_metadata at its download, not as a file it could not read", async () => {
    const { extractor, ports } = world();
    expect(await lookupMetadata(ports, { bookId: 1, signal: AbortSignal.abort() })).toMatchObject(aborted);
    expect(extractor.calls).toEqual([]);
  });

  it("ends the no_text check at its download, not as a Book it could not tell of", async () => {
    const { server, extractor, ports } = world();
    const request = { limit: 50, checks: ["no_text"] as const, signal: AbortSignal.abort() };
    expect(await checkMetadata(ports, request)).toMatchObject(aborted);
    expect(server.downloadLimits).toHaveLength(1);
    expect(extractor.calls).toEqual([]);
  });
});

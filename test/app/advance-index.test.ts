// The use-case that brings an Index on, over the fakes, the hash embedder and the Index store in memory: which Books a
// run takes and in which order, a run that is stopped and the next one, a Selection made again, and a Book that fails.
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { advanceIndex, type AdvanceIndexPorts, type AdvanceIndexRequest } from "../../src/app/advance-index.js";
import type { BookWriter, IndexedBook, WriterClaim } from "../../src/app/ports/index-store.js";
import { createLibraryResolver } from "../../src/app/library-resolver.js";
import type { IndexRun, IndexRunEvent } from "../../src/domain/index-run/index-run.js";
import { ok } from "../../src/domain/kernel/result.js";
import { aBook } from "../fakes/builders.js";
import { FakeBookTextSource } from "../fakes/fake-book-text-source.js";
import { FakeContentServer } from "../fakes/fake-content-server.js";
import { FakeFigureInventorySource } from "../fakes/fake-figure-inventory-source.js";
import { hashEmbedder } from "../fakes/hash-embedder.js";
import { memoryIndexStore, queryFor, stemmer, valueOf } from "../fakes/indexed-books.js";
import { ManualClock } from "../fakes/manual-clock.js";

const LIB = "Test_Lib";
const SEA = "authors:keeper";

/** Book 1 is the oldest and Book 4 the newest; Book 3 has no Format with text. */
const BOOKS = [
  aBook({ id: 1, title: "Tides", authors: ["Ann Keeper"], added: "2026-01-01T00:00:00+00:00" }),
  aBook({ id: 2, title: "Bread", authors: ["Bo Ray"], added: "2026-01-02T00:00:00+00:00" }),
  aBook({ id: 3, title: "Scans", authors: ["Bo Ray"], added: "2026-01-03T00:00:00+00:00" }),
  aBook({ id: 4, title: "Lamps", authors: ["Ann Keeper"], added: "2026-01-04T00:00:00+00:00" }),
];
const NO_TEXT = { code: "no_extractable_format", retryable: false, formats: [] };

let index: ReturnType<typeof memoryIndexStore>;
let texts: FakeBookTextSource;
let written: IndexedBook[];
let ports: AdvanceIndexPorts;

/** `store` as a writer that keeps what went through it. */
const recording = (store: BookWriter): BookWriter => ({
  claim: (libraryId, request) => {
    const claim = store.claim(libraryId, request);
    if (!claim.ok) return claim;
    const replaceBook: WriterClaim["replaceBook"] = (book) => {
      written.push(book);
      return claim.value.replaceBook(book);
    };
    return ok({ ...claim.value, replaceBook });
  },
});

beforeEach(() => {
  index = memoryIndexStore();
  written = [];
  texts = new FakeBookTextSource({
    [`${LIB}/1`]: { epub: "The tide turns twice in a day." },
    [`${LIB}/2`]: { epub: "Knead the dough for ten minutes." },
    [`${LIB}/3`]: {},
    [`${LIB}/4`]: { epub: "Whale oil burns bright in the lamp of the tower." },
  });
  const server = new FakeContentServer({
    info: { libraries: [{ id: LIB, name: "Test Lib" }], defaultLibraryId: LIB },
    books: { [LIB]: BOOKS },
    matches: { [LIB]: { [SEA]: [1, 4] } },
  });
  ports = {
    server,
    libraries: createLibraryResolver({ server }),
    texts,
    inventories: new FakeFigureInventorySource(texts),
    embedder: hashEmbedder,
    stemmer,
    indexed: index,
    writer: recording(index),
    clock: new ManualClock(),
  };
});
afterEach(() => index.close());

/** Runs as `index build` does, and answers what the run did. */
async function run(request: Partial<AdvanceIndexRequest> = {}): Promise<IndexRun> {
  const done = await advanceIndex(ports, { purpose: "write", writer: "index build", ...request });
  if (!done.ok) throw new Error(`the run did not begin: ${JSON.stringify(done.error)}`);
  return done.value;
}

const writtenIds = () => written.map(({ bookId }) => bookId);

describe("advanceIndex", () => {
  it("indexes every Book with text, newest first, and names the one it skips", async () => {
    await expect(run()).resolves.toEqual({
      libraryId: LIB,
      added: 3,
      skipped: [{ bookId: 3, error: NO_TEXT }],
      remaining: 0,
    });
    expect(writtenIds()).toEqual([4, 2, 1]);
    const found = index.findByWords(LIB, { scope: "library", query: queryFor(index, LIB, "lamp"), depth: 5 });
    expect(valueOf(found).map(({ cleanText }) => cleanText)).toEqual([
      "Whale oil burns bright in the lamp of the tower.",
    ]);
  });

  it("reports each Book when it is done, a skipped one too", async () => {
    const events: IndexRunEvent[] = [];
    await run({ report: (event) => events.push(event) });
    expect(events).toEqual([
      { kind: "started", libraryId: LIB, selected: 4, waiting: 4, hints: [] },
      { kind: "indexed", bookId: 4, number: 1, of: 4, chunks: 1 },
      { kind: "skipped", bookId: 3, number: 2, of: 4, error: NO_TEXT },
      { kind: "indexed", bookId: 2, number: 3, of: 4, chunks: 1 },
      { kind: "indexed", bookId: 1, number: 4, of: 4, chunks: 1 },
    ]);
  });

  it("keeps what a stopped run finished, and the next one goes on with the rest", async () => {
    const stop = new AbortController();
    const first = await run({
      signal: stop.signal,
      report: ({ kind }) => {
        if (kind === "indexed") stop.abort();
      },
    });
    expect(first).toEqual({ libraryId: LIB, added: 1, skipped: [], remaining: 3, stopped: { code: "cancelled" } });
    expect(valueOf(index.bookIds(LIB))).toEqual([4]);

    await expect(run()).resolves.toMatchObject({ added: 2, remaining: 0 });
    expect(writtenIds()).toEqual([4, 2, 1]);
  });

  it("does nothing for a Book the Index holds", async () => {
    await run();
    written.length = 0;
    await expect(run({ selection: { within: SEA } })).resolves.toEqual({
      libraryId: LIB,
      added: 0,
      skipped: [],
      remaining: 0,
    });
    expect(writtenIds()).toEqual([]);
  });

  it("takes only the Books of a Selection", async () => {
    await expect(run({ selection: { within: SEA } })).resolves.toMatchObject({ added: 2, skipped: [] });
    expect(writtenIds()).toEqual([4, 1]);
  });

  it("makes the Books of a Selection again when asked, and the run right after has nothing to do", async () => {
    await run();
    written.length = 0;
    texts.setText({ libraryId: LIB, bookId: 4, format: "epub" }, "The wick is trimmed before dusk.");
    await expect(run({ selection: { within: SEA, again: true } })).resolves.toMatchObject({ added: 2 });
    expect(written.map(({ bookId, chunks }) => [bookId, chunks.map(({ text }) => text)])).toEqual([
      [4, ["The wick is trimmed before dusk."]],
      [1, ["The tide turns twice in a day."]],
    ]);
    written.length = 0;
    await run({ selection: { within: SEA } });
    expect(writtenIds()).toEqual([]);
  });
});

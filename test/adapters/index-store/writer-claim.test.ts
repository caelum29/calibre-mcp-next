// The Writer's claim (#993): one process writes into an Index at a time, a claim without a heartbeat is free again after
// 60 s, and a holder that lost it writes nothing more.
import { mkdtempSync, rmSync } from "node:fs";
import { mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createIndexFiles, type IndexFiles } from "../../../src/adapters/index-store/index-files.js";
import { createSqliteIndexStore, type SqliteIndexStore } from "../../../src/adapters/index-store/sqlite-index-store.js";
import type { WriterClaim } from "../../../src/app/ports/index-store.js";
import { hashEmbedder, hashVector } from "../../fakes/hash-embedder.js";
import { indexedBook, valueOf } from "../../fakes/indexed-books.js";

const LIB = "Books";
const START = Date.UTC(2027, 0, 2, 12);
const book = (bookId: number, text = "whale oil") => indexedBook({ bookId, chunks: [text] });

let dataDir: string;
let files: IndexFiles;
let now: number;
const opened: SqliteIndexStore[] = [];

/** One process on the Index, with a clock that only the test moves. */
function open(own: IndexFiles = files, clock = { now: () => now }): SqliteIndexStore {
  const store = createSqliteIndexStore({ files: own, clock });
  opened.push(store);
  return store;
}

const claim = (store: SqliteIndexStore, booksTotal = 9) => store.claim(LIB, { writer: "index build", booksTotal });
const claimed = (store: SqliteIndexStore): WriterClaim => valueOf(claim(store));
const bookIds = () =>
  valueOf(open().findByVector(LIB, { scope: "library", vector: hashVector("whale oil"), depth: 9 })).map(
    ({ bookId }) => bookId,
  );
const held = (since: number, booksDone = 0) => ({
  holder: `index build (process ${process.pid})`,
  since,
  booksDone,
  booksTotal: 9,
});
const busy = (writer?: object) => ({
  ok: false,
  error: { code: "index_busy", file: files.pathOf(LIB), ...(writer && { writer }) },
});

beforeEach(() => {
  now = START;
  dataDir = mkdtempSync(join(tmpdir(), "writer-claim-"));
  files = createIndexFiles({ dataDir, embedder: hashEmbedder.description, busyTimeoutMs: 50 });
});
afterEach(() => {
  for (const store of opened.splice(0)) store.close();
  vi.useRealTimers();
  rmSync(dataDir, { recursive: true, force: true });
});

describe("a second writer", () => {
  it("is refused with who holds the claim, since when and how far it is", () => {
    const first = claimed(open());
    first.report(4);
    valueOf(first.replaceBook(book(1)));
    now += 5000;
    expect(claim(open())).toEqual(busy(held(START, 4)));
    expect(open().stateOf(LIB)).toEqual({ ok: true, value: { writer: held(START, 4) } });
  });

  it("is refused in the same process too", () => {
    const store = open();
    claimed(store);
    expect(claim(store)).toEqual(busy(held(START)));
  });

  it("gets the claim once the first released it, and nothing is written through the released one", () => {
    const first = claimed(open());
    first.release();
    expect(open().stateOf(LIB)).toEqual({ ok: true, value: {} });
    expect(first.replaceBook(book(1))).toEqual(busy());
    const second = claimed(open());
    expect(first.replaceBook(book(1))).toEqual(busy(held(START)));
    valueOf(second.replaceBook(book(2)));
    expect(bookIds()).toEqual([2]);
  });
});

describe("a claim without a heartbeat", () => {
  it("is held for 60 s and then free", () => {
    claimed(open());
    now += 59_999;
    expect(claim(open())).toEqual(busy(held(START)));
    now += 1;
    expect(open().stateOf(LIB)).toEqual({ ok: true, value: {} });
    claimed(open());
    expect(claim(open())).toEqual(busy(held(now)));
  });

  it("is still its holder's when it wakes up and nobody took over", () => {
    const sleeper = claimed(open());
    now += 3_600_000;
    valueOf(sleeper.replaceBook(book(1)));
    expect(bookIds()).toEqual([1]);
    expect(claim(open())).toEqual(busy(held(START)));
  });

  it("writes nothing more once another took over, also after that one is done", () => {
    const sleeper = claimed(open());
    valueOf(sleeper.replaceBook(book(1)));
    now += 60_000;
    const next = claimed(open());
    const lost = busy(held(now));
    expect([sleeper.replaceBook(book(2)), sleeper.removeBooks([1])]).toEqual([lost, lost]);
    sleeper.release();
    valueOf(next.replaceBook(book(3)));
    next.release();
    expect([sleeper.replaceBook(book(2)), sleeper.removeBooks([1])]).toEqual([busy(), busy()]);
    expect(bookIds()).toEqual([1, 3]);
  });

  it("is free too when its last heartbeat lies far in the future, since the clock was set back", () => {
    claimed(open());
    now -= 59_999;
    expect(claim(open())).toEqual(busy(held(START)));
    now -= 1;
    expect(claim(open()).ok).toBe(true);
  });
});

describe("the heartbeat", () => {
  const clock = { now: () => Date.now() };
  beforeEach(() => {
    vi.useFakeTimers({ now: START });
  });

  it("keeps a claim alive every 10 s while no Book is finished, and carries the progress", () => {
    const first = claimed(open(files, clock));
    vi.advanceTimersByTime(3_600_000);
    first.report(7);
    expect(claim(open(files, clock))).toEqual(busy(held(START)));
    vi.advanceTimersByTime(10_000);
    expect(claim(open(files, clock))).toEqual(busy(held(START, 7)));
  });

  it("ends with the claim, and with the store", () => {
    const first = claimed(open(files, clock));
    first.release();
    expect(vi.getTimerCount()).toBe(0);
    const store = open(files, clock);
    claimed(store);
    store.close();
    expect(vi.getTimerCount()).toBe(0);
    expect(open(files, clock).stateOf(LIB)).toEqual({ ok: true, value: {} });
  });

  it("does not end the process with a fault that the next commit answers", () => {
    const first = claimed(open(files, clock));
    const file = files.pathOf(LIB);
    rmSync(file);
    mkdirSync(file);
    vi.advanceTimersByTime(10_000);
    expect(() => first.replaceBook(book(1))).toThrow();
    expect(() => first.release()).not.toThrow();
  });

  it("stops when another took over", () => {
    claimed(open(files, clock));
    // a computer that slept: the time went on and no timer ran
    vi.setSystemTime(START + 60_000);
    claimed(open(files, clock));
    expect(vi.getTimerCount()).toBe(2);
    vi.advanceTimersByTime(10_000);
    expect(vi.getTimerCount()).toBe(1);
  });
});

/** Files on a disk with room for the Index and few pages more. */
const nearlyFull: IndexFiles["open"] = (libraryId, options) => {
  const connection = files.open(libraryId, options);
  if (connection.ok) {
    const pages = connection.value.prepare("PRAGMA page_count").get()?.["page_count"];
    connection.value.exec(`PRAGMA max_page_count = ${Number(pages) + 4}`);
  }
  return connection;
};

it("a claim that a run forgot does not keep the process alive", () => {
  const before = process.getActiveResourcesInfo();
  claimed(open());
  expect(process.getActiveResourcesInfo()).toEqual(before);
});

describe("a full disk", () => {
  it("is disk_full at the commit, and the Index keeps what it had", () => {
    const first = claimed(open());
    valueOf(first.replaceBook(book(1)));
    first.release();
    const full = claimed(open({ ...files, open: nearlyFull }));
    const large = indexedBook({ bookId: 1, chunks: Array.from({ length: 60 }, (_, i) => `whale oil ${i}`) });
    const error = { code: "disk_full", folder: dirname(files.pathOf(LIB)) };
    expect(full.replaceBook(large)).toEqual({ ok: false, error });
    expect(bookIds()).toEqual([1]);
    expect(
      valueOf(open().findByVector(LIB, { scope: { bookId: 1 }, vector: hashVector("oil"), depth: 99 })),
    ).toHaveLength(1);
  });
});

// Two server processes share one Index file: a writer waits for the lock of another, and a reader does not. Ported from
// the Old server's test/semantic/store-concurrency.test.ts.
import { existsSync, readdirSync, statSync, writeFileSync } from "node:fs";
import { basename, dirname } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { openIndex } from "../../../src/adapters/index-store/open-index.js";
import { hashEmbedder } from "../../fakes/hash-embedder.js";
import { axis, type IndexFile, indexFile, LIB, memoryStore, type OldStore } from "./old-store.js";

const chunk = (body: string) => ({ body, charStart: 0, charEnd: body.length, vector: axis(0) });
const bookIds = (s: OldStore) => s.searchLibrary(LIB, axis(0), 10).map((h) => h.bookId);

describe("an Index file across processes (calibre-mcp #196)", () => {
  let index: IndexFile;
  beforeEach(() => {
    index = indexFile();
  });
  afterEach(() => index.remove());

  it("opens the index in WAL mode", () => {
    const s = index.store(1234);
    s.replaceBook(LIB, { bookId: 1, title: "A", authors: [] }, [chunk("alpha")]);
    // journal_mode is persistent in the file, so a fresh connection sees it.
    const raw = index.raw();
    expect(raw.prepare("PRAGMA journal_mode").get()).toMatchObject({ journal_mode: "wal" });
  });

  it("waits 5 s for a lock unless it is told otherwise", () => {
    const identity = { libraryId: LIB, embedder: hashEmbedder.description };
    const db = openIndex(index.file, identity);
    expect(db.prepare("PRAGMA busy_timeout").get()).toEqual({ timeout: 5000 });
    db.close();
  });

  it("a writer waits out another connection's write lock instead of failing at once", () => {
    const a = index.store(5000);
    a.replaceBook(LIB, { bookId: 1, title: "A", authors: [] }, [chunk("alpha")]);
    const b = index.store(300);
    // "Desktop" holds the write lock; "Claude Code" tries to commit a book.
    const holder = index.raw();
    holder.exec("BEGIN IMMEDIATE");
    const t0 = Date.now();
    expect(() => b.replaceBook(LIB, { bookId: 2, title: "B", authors: [] }, [chunk("beta")])).toThrow(/locked|busy/i);
    // Without busy_timeout this fails in ~0 ms; with it the writer waited ~300 ms first.
    expect(Date.now() - t0).toBeGreaterThanOrEqual(250);
    holder.exec("ROLLBACK");
    // Lock released → the same write now goes through.
    b.replaceBook(LIB, { bookId: 2, title: "B", authors: [] }, [chunk("beta")]);
    expect(bookIds(a)).toEqual([1, 2]);
  });

  it("readers are not blocked by an open write transaction (WAL)", () => {
    const a = index.store(5000);
    a.replaceBook(LIB, { bookId: 1, title: "A", authors: [] }, [chunk("alpha")]);
    a.close();
    const holder = index.raw();
    holder.exec("BEGIN IMMEDIATE");
    const b = index.store(0); // no waiting at all: a read must still succeed
    expect(bookIds(b)).toEqual([1]);
    expect(b.searchLibraryFts(LIB, "alpha", 5)).toHaveLength(1);
    holder.exec("ROLLBACK");
  });

  it("close() checkpoints the WAL so the .sqlite is self-contained to copy or move", () => {
    const s = index.store(5000);
    s.replaceBook(LIB, { bookId: 1, title: "A", authors: [] }, [chunk("alpha")]);
    index.raw().prepare("SELECT count(*) FROM books").get(); // a second connection keeps the side files
    s.close();
    const wal = `${index.file}-wal`;
    // Last connection closed: SQLite removes the side files, or TRUNCATE left an empty one.
    expect(!existsSync(wal) || statSync(wal).size === 0).toBe(true);
  });

  it("close() lets the file go, so that the last one takes the side files away", () => {
    const s = index.store();
    s.replaceBook(LIB, { bookId: 1, title: "A", authors: [] }, [chunk("alpha")]);
    s.close();
    expect(readdirSync(dirname(index.file))).toEqual([basename(index.file)]);
  });

  it("a file that is no Index is refused and let go", () => {
    writeFileSync(index.file, "no database, only text that is longer than a header of SQLite would be".repeat(20));
    expect(() => bookIds(index.store())).toThrow(/not a database/);
    expect(readdirSync(dirname(index.file))).toEqual([basename(index.file)]);
  });

  it("keeps the configured :memory: index working (WAL is a no-op there)", () => {
    const s = memoryStore();
    s.replaceBook(LIB, { bookId: 1, title: "A", authors: [] }, [chunk("alpha")]);
    expect(bookIds(s)).toEqual([1]);
  });
});

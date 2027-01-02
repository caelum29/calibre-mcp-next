// Which Books an Index holds, as a run over it asks before it takes any.
import { mkdtempSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createIndexFiles } from "../../../src/adapters/index-store/index-files.js";
import { createSqliteIndexStore } from "../../../src/adapters/index-store/sqlite-index-store.js";
import { createSystemClock } from "../../../src/adapters/runtime/system-clock.js";
import { hashEmbedder } from "../../fakes/hash-embedder.js";
import { indexedBook, valueOf, withWrites } from "../../fakes/indexed-books.js";

const LIB = "Test_Lib";
let dataDir: string;
beforeEach(() => {
  dataDir = mkdtempSync(join(tmpdir(), "cmcp-book-ids-"));
});
afterEach(() => rmSync(dataDir, { recursive: true, force: true }));

const open = () => {
  const files = createIndexFiles({ dataDir, embedder: hashEmbedder.description });
  return withWrites(createSqliteIndexStore({ files, clock: createSystemClock() }));
};

describe("the ids of the Books an Index holds", () => {
  it("are those written and not removed, also for another process", () => {
    const store = open();
    for (const bookId of [3, 1, 7]) store.replaceBook(LIB, indexedBook({ bookId, chunks: ["whale oil"] }));
    store.removeBooks(LIB, [1]);
    const other = open();
    expect(new Set(valueOf(other.bookIds(LIB)))).toEqual(new Set([3, 7]));
    other.close();
    store.close();
  });

  it("are not there without an Index, and asking makes none", () => {
    const store = open();
    expect(store.bookIds(LIB)).toEqual({ ok: false, error: { code: "index_missing", libraryId: LIB } });
    store.close();
    expect(readdirSync(dataDir)).toEqual([]);
  });
});

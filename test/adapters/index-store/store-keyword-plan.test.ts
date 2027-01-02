// The keyword half leaves out a word that is in more than half of the Chunks of this Index, as it is now; without term
// statistics it matches every word. Ported from the Old server's test/semantic/store-keyword-plan-651.test.ts and
// store-keyword-plan-fallback-651.test.ts.
import { constants, type DatabaseSync } from "node:sqlite";
import { describe, expect, it, onTestFinished } from "vitest";
import { openIndex } from "../../../src/adapters/index-store/open-index.js";
import { hashEmbedder } from "../../fakes/hash-embedder.js";
import { indexFile, LIB, memoryStore, type OldStore, oldStoreOver } from "./old-store.js";

function addBook(s: OldStore, bookId: number, body: string): void {
  s.replaceBook(LIB, { bookId, title: `Book ${bookId}`, authors: ["A"] }, [
    { charStart: 0, charEnd: body.length, body },
  ]);
}

/** One single-chunk book per body, ids 1..n. */
function fill(s: OldStore, bodies: string[]): OldStore {
  for (const [i, body] of bodies.entries()) addBook(s, i + 1, body);
  return s;
}
const storeOf = (bodies: string[]) => fill(memoryStore(), bodies);

// "the" sits in 3 of 4 chunks (0.75 > 0.5); "zeta" in one
const BODIES = ["the zeta function", "the borrow checker", "the async runtime", "lock free queues"];

describe("store keyword half with the plan", () => {
  it("does not match books on a pruned word alone", () => {
    const s = storeOf(BODIES);
    expect(s.searchLibraryFts(LIB, "the zeta", 10).map((h) => h.bookId)).toEqual([1]);
  });

  it("prunes in book scope with the library statistics", () => {
    const s = storeOf(BODIES);
    expect(s.searchBookFts(LIB, 2, "the zeta", 10)).toEqual([]);
  });

  // known limit of the guard ("never drop every term"): a query word absent from the index still counts as
  // kept, so a negative query loses its stop-word noise, and a one-chunk library (every indexed word at
  // share 1.0) matches nothing on such a query
  it("matches nothing when every indexed query word is too common and the rest are absent", () => {
    const s = storeOf(["Teams compare Raft and Paxos"]);
    expect(s.searchLibraryFts(LIB, "консенсус в системах Raft Paxos", 10)).toEqual([]);
  });

  it("recomputes the shares after a book removal", () => {
    const s = storeOf(BODIES);
    expect(s.searchLibraryFts(LIB, "the async", 10).map((h) => h.bookId)).toEqual([3]);
    // "the" now in 1 of 2 chunks (0.5, not above it): the warm 3-of-4 share must not survive
    s.deleteBooks(LIB, [2, 3]);
    expect(s.searchLibraryFts(LIB, "the async", 10).map((h) => h.bookId)).toEqual([1]);
  });

  it("recomputes the shares after its own write", () => {
    const s = storeOf(BODIES);
    expect(s.searchLibraryFts(LIB, "lock zeta", 10).map((h) => h.bookId)).toEqual([1, 4]);
    // "lock" now in 4 of 7 chunks: the cached share (1 of 4) must not survive the write
    addBook(s, 5, "lock striping");
    addBook(s, 6, "lock ordering");
    addBook(s, 7, "lock elision");
    expect(s.searchLibraryFts(LIB, "lock zeta", 10).map((h) => h.bookId)).toEqual([1]);
  });
});

it("recomputes the shares after a write of another process", () => {
  const index = indexFile();
  onTestFinished(index.remove);
  const writer = fill(index.store(), BODIES);
  const reader = index.store();
  expect(reader.searchLibraryFts(LIB, "lock zeta", 10).map((h) => h.bookId)).toEqual([1, 4]);
  for (const bookId of [5, 6, 7]) addBook(writer, bookId, "lock");
  expect(reader.searchLibraryFts(LIB, "lock zeta", 10).map((h) => h.bookId)).toEqual([1]);
});

/** A connection of an SQLite that lacks fts5vocab: it is refused when the table is made. */
const withoutVocab = (): DatabaseSync => {
  const db = openIndex(":memory:", { libraryId: LIB, embedder: hashEmbedder.description });
  db.setAuthorizer((action, _table, module) =>
    action === constants.SQLITE_CREATE_VTABLE && module === "fts5vocab" ? constants.SQLITE_DENY : constants.SQLITE_OK,
  );
  return db;
};

describe("store keyword half without term statistics", () => {
  it("matches on every word when fts5vocab fails", () => {
    const s = fill(oldStoreOver(withoutVocab), BODIES);
    expect(s.searchLibraryFts(LIB, "the zeta", 10).map((h) => h.bookId)).toEqual([1, 2, 3]);
    s.close();
  });
});

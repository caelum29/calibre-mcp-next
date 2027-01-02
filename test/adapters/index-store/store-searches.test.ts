// Both halves over one Index: what is found, by what, and in which order. Ported from the Old server's
// test/semantic/store.test.ts, with the cases on hits of store-matter-kind-605.test.ts and library-candidates-604.test.ts.
import { describe, expect, it } from "vitest";
import { axis, LIB, memoryStore as store, type OldChunk, type OldStore } from "./old-store.js";

function chunk(body: string, axisIdx: number, start = 0): OldChunk {
  return { body, charStart: start, charEnd: start + body.length, vector: axis(axisIdx) };
}

describe("SqliteIndexStore", () => {
  it("round-trips a book and ranks passages by cosine", () => {
    const s = store();
    s.replaceBook(LIB, { bookId: 1, title: "Rust Book", authors: ["Steve"] }, [
      chunk("ownership and borrowing", 0),
      chunk("async runtimes", 5),
    ]);
    // Query aligned with axis 0 → first chunk wins.
    const hits = s.searchBook(LIB, 1, axis(0), 5);
    expect(hits[0]!.body).toBe("ownership and borrowing");
    expect(hits[0]!.score).toBeGreaterThan(hits[1]!.score);
  });

  it("searchLibrary returns the best chunk per book, ranked", () => {
    const s = store();
    s.replaceBook(LIB, { bookId: 1, title: "Book One", authors: ["A"] }, [chunk("alpha", 0)]);
    s.replaceBook(LIB, { bookId: 2, title: "Book Two", authors: ["B"] }, [chunk("beta", 3)]);
    const hits = s.searchLibrary(LIB, axis(3), 10);
    expect(hits[0]!.bookId).toBe(2); // axis-3 query → Book Two ranks first
    expect(hits[0]!.title).toBe("Book Two");
    expect(hits.map((h) => h.bookId).sort((a, b) => a - b)).toEqual([1, 2]);
  });

  it("library hits carry the FULL chunk body", () => {
    const s = store();
    const long = "x".repeat(400);
    s.replaceBook(LIB, { bookId: 1, title: "Long", authors: [] }, [chunk(long, 0)]);
    const [vec] = s.searchLibrary(LIB, axis(0), 5);
    expect(vec!.body).toHaveLength(400); // rerankers need the whole passage
    const [kw] = s.searchLibraryFts(LIB, "x".repeat(400), 5);
    expect(kw!.body).toHaveLength(400);
  });

  it("replaceBook is idempotent (re-index replaces, not appends)", () => {
    const s = store();
    s.replaceBook(LIB, { bookId: 1, title: "V1", authors: [] }, [chunk("a", 0), chunk("b", 1)]);
    s.replaceBook(LIB, { bookId: 1, title: "V2", authors: [] }, [chunk("c", 2)]);
    const hits = s.searchLibrary(LIB, axis(2), 5);
    expect(hits[0]!.title).toBe("V2");
    expect(s.searchBook(LIB, 1, axis(2), 5).map((h) => h.body)).toEqual(["c"]);
  });

  it("searchBookFts finds passages by stemmed keyword (EN + RU)", () => {
    const s = store();
    s.replaceBook(LIB, { bookId: 1, title: "Mixed", authors: [] }, [
      chunk("Ownership rules and borrowing", 0, 0),
      chunk("книга про программирование", 1, 40),
    ]);
    // Query stems the same way the body was stemmed: "borrowing" → "borrow".
    const en = s.searchBookFts(LIB, 1, "borrow", 5);
    expect(en[0]!.body).toContain("borrowing");
    // RU inflection: query "книги" and body "книга" both stem to "книг".
    const ru = s.searchBookFts(LIB, 1, "книг", 5);
    expect(ru[0]!.body).toContain("книга");
  });

  it("searchLibraryFts ranks the best chunk per book by bm25", () => {
    const s = store();
    s.replaceBook(LIB, { bookId: 1, title: "Rust", authors: [] }, [chunk("ownership and lifetimes", 0)]);
    s.replaceBook(LIB, { bookId: 2, title: "Async", authors: [] }, [chunk("async await futures", 1)]);
    const hits = s.searchLibraryFts(LIB, "async", 10);
    expect(hits).toHaveLength(1);
    expect(hits[0]!.bookId).toBe(2);
    expect(hits[0]!.score).toBeLessThan(0); // bm25 is negative
  });

  it("keeps FTS in sync when replaceBook re-indexes a book (delete trigger)", () => {
    const s = store();
    s.replaceBook(LIB, { bookId: 1, title: "V1", authors: [] }, [chunk("dijkstra shortest path", 0)]);
    expect(s.searchBookFts(LIB, 1, "dijkstra", 5)).toHaveLength(1);
    // Re-index with different text — the old chunk's FTS row must be gone, not orphaned.
    s.replaceBook(LIB, { bookId: 1, title: "V2", authors: [] }, [chunk("gradient descent", 0)]);
    expect(s.searchBookFts(LIB, 1, "dijkstra", 5)).toHaveLength(0);
    expect(s.searchBookFts(LIB, 1, "gradient", 5)).toHaveLength(1);
  });

  it("returns [] for a query with no searchable tokens", () => {
    const s = store();
    s.replaceBook(LIB, { bookId: 1, title: "T", authors: [] }, [chunk("hello", 0)]);
    expect(s.searchBookFts(LIB, 1, "   ", 5)).toEqual([]);
    expect(s.searchLibraryFts(LIB, "", 5)).toEqual([]);
  });
});

describe("book_meta FTS column (title/authors visible to the keyword half)", () => {
  it("library scope: a query matching only the TITLE surfaces the book's chunks", () => {
    const s = store();
    s.replaceBook(LIB, { bookId: 1, title: "Distributed Consensus", authors: ["Leslie"] }, [
      chunk("nodes exchange votes until a quorum agrees", 0),
    ]);
    // "consensus" never occurs in the body — only the title carries it.
    const hits = s.searchLibraryFts(LIB, "consensus", 5);
    expect(hits.map((h) => h.bookId)).toEqual([1]);
  });

  it("book scope: a title-only query returns the book's passages", () => {
    const s = store();
    s.replaceBook(LIB, { bookId: 1, title: "Distributed Consensus", authors: [] }, [
      chunk("nodes exchange votes until a quorum agrees", 0),
    ]);
    const hits = s.searchBookFts(LIB, 1, "consensus", 5);
    expect(hits[0]!.body).toContain("quorum");
  });

  it("matches by AUTHOR name too", () => {
    const s = store();
    s.replaceBook(LIB, { bookId: 1, title: "Refactoring", authors: ["Martin Fowler"] }, [
      chunk("extract method and rename variable", 0),
    ]);
    expect(s.searchLibraryFts(LIB, "fowler", 5).map((h) => h.bookId)).toEqual([1]);
  });

  it("title matching stems like the body (RU inflection reaches the title)", () => {
    const s = store();
    s.replaceBook(LIB, { bookId: 1, title: "Книги о программировании", authors: [] }, [
      chunk("вводная глава без повторения заголовка", 0),
    ]);
    // Query "книга" and title "Книги" both stem to "книг".
    expect(s.searchLibraryFts(LIB, "книга", 5).map((h) => h.bookId)).toEqual([1]);
  });

  it("a prose (body) match outranks a title-only match — meta helps, never dominates", () => {
    const s = store();
    s.replaceBook(LIB, { bookId: 1, title: "Rust Book", authors: [] }, [chunk("ownership and borrowing rules", 0)]);
    s.replaceBook(LIB, { bookId: 2, title: "Ownership Guide", authors: [] }, [chunk("unrelated cooking recipes", 1)]);
    const hits = s.searchLibraryFts(LIB, "ownership", 5);
    expect(hits.map((h) => h.bookId)).toEqual([1, 2]); // body match first, meta-only second
  });

  it("re-indexing under a new title drops the old title from the FTS index", () => {
    const s = store();
    s.replaceBook(LIB, { bookId: 1, title: "Old Title Alpha", authors: [] }, [chunk("some text", 0)]);
    expect(s.searchLibraryFts(LIB, "alpha", 5)).toHaveLength(1);
    s.replaceBook(LIB, { bookId: 1, title: "New Title Beta", authors: [] }, [chunk("some text", 0)]);
    expect(s.searchLibraryFts(LIB, "alpha", 5)).toHaveLength(0);
    expect(s.searchLibraryFts(LIB, "beta", 5)).toHaveLength(1);
  });
});

describe("front matter kind (calibre-mcp #18)", () => {
  it("round-trips matterKind front through replaceBook → searchBook and searchBookFts", () => {
    const s = store();
    s.replaceBook(LIB, { bookId: 1, title: "T", authors: [] }, [
      { ...chunk("praise for this book", 0), matterKind: "front" },
      { ...chunk("real body definition", 1, 100) },
    ]);
    const vec = s.searchBook(LIB, 1, axis(0), 5);
    expect(vec.find((h) => h.body.startsWith("praise"))!.matterKind).toBe("front");
    expect(vec.find((h) => h.body.startsWith("real"))!.matterKind).toBe("body");
    const kw = s.searchBookFts(LIB, 1, "praise body definition", 5);
    expect(kw.find((h) => h.body.startsWith("praise"))!.matterKind).toBe("front");
    expect(kw.find((h) => h.body.startsWith("real"))!.matterKind).toBe("body");
  });
});

// the keyword half reaches identifier tokens (c++, c#, node.js) kept whole in the raw body column,
// mid-sentence and sentence-final ("… in C++."), and still stems plain words
describe("identifier-like query tokens reach the raw body column (calibre-mcp #634)", () => {
  const FILLER = ["gardening and soil", "baking bread at home", "a short history of sailing"];

  /** Books 1–3: mid-sentence identifier, sentence-final identifier, look-alike only; 4–6 filler. */
  function seed(mid: string, final: string, lookalike: string): OldStore {
    const s = store();
    s.replaceBook(LIB, { bookId: 1, title: "One", authors: [] }, [chunk(mid, 0)]);
    s.replaceBook(LIB, { bookId: 2, title: "Two", authors: [] }, [chunk(final, 1)]);
    s.replaceBook(LIB, { bookId: 3, title: "Three", authors: [] }, [chunk(lookalike, 2)]);
    for (const [i, text] of FILLER.entries()) {
      s.replaceBook(LIB, { bookId: 4 + i, title: "Filler", authors: [] }, [chunk(text, 3 + i)]);
    }
    return s;
  }

  it.each([
    ["c++", "templates in C++ are compiled eagerly", "the engine is written in C++.", "the letter c"],
    ["c#", "async methods in C# return tasks", "the service is written in C#.", "the letter c"],
    ["node.js", "streams in Node.js are event emitters", "the server runs on Node.js.", "a node in js"],
  ])("ranks both %s chunks above the look-alike chunk", (query, ...[mid, final, lookalike]) => {
    const s = seed(mid, final, lookalike);
    const ids = s.searchLibraryFts(LIB, query, 10).map((h) => h.bookId);
    expect([ids.slice(0, 2).sort((a, b) => a - b), ids[2]]).toEqual([[1, 2], 3]);
  });

  it("book scope ranks the identifier passages above the look-alike passage", () => {
    const s = store();
    s.replaceBook(LIB, { bookId: 1, title: "One", authors: [] }, [
      chunk("the letter c", 0, 0),
      chunk("templates in C++ are compiled eagerly", 1, 100),
      chunk("the engine is written in C++.", 2, 200),
      ...FILLER.map((text, i) => chunk(text, 3 + i, 300 + i * 100)),
    ]);
    const starts = s.searchBookFts(LIB, 1, "c++", 10).map((h) => h.charStart);
    expect([starts.slice(0, 2).sort((a, b) => a - b), starts[2]]).toEqual([[100, 200], 0]);
  });

  it("still matches a plain word by its stem (templates → template)", () => {
    const s = seed("one template here", "nothing relevant", "nothing at all");
    expect(s.searchLibraryFts(LIB, "templates", 10).map((h) => h.bookId)).toEqual([1]);
  });
});

/** A Book with one Chunk of each of three kinds. */
function threeKinds(): OldStore {
  const s = store();
  s.replaceBook(LIB, { bookId: 1, title: "Book", authors: ["A"] }, [
    { ...chunk("zebra contents", 0, 0), matterKind: "front" },
    { ...chunk("zebra chapter prose", 1, 100), matterKind: "body" },
    { ...chunk("zebra index, 12", 2, 200), matterKind: "back_index" },
  ]);
  return s;
}

describe("hits carry their matter kind (calibre-mcp #605)", () => {
  it("book scope, both halves", () => {
    const s = threeKinds();
    expect(s.searchBook(LIB, 1, axis(2), 1).map((h) => [h.charStart, h.matterKind])).toEqual([[200, "back_index"]]);
    expect(
      s
        .searchBookFts(LIB, 1, "zebra", 3)
        .map((h) => [h.charStart, h.matterKind])
        .sort((a, b) => Number(a[0]) - Number(b[0])),
    ).toEqual([
      [0, "front"],
      [100, "body"],
      [200, "back_index"],
    ]);
  });

  it("library scope, both halves", () => {
    const s = threeKinds();
    expect(s.searchLibrary(LIB, axis(1), 1).map((h) => h.matterKind)).toEqual(["body"]);
    expect(s.searchLibraryFts(LIB, "prose", 1).map((h) => h.matterKind)).toEqual(["body"]);
  });
});

describe("library hits carry their chunk id (calibre-mcp #604)", () => {
  it("vector and keyword library hits name the chunk book scope reports for the same passage", () => {
    const s = store();
    s.replaceBook("L", { bookId: 1, title: "One", authors: [] }, [
      { body: "plain opening words", charStart: 0, charEnd: 19, vector: axis(0) },
      { body: "the zebra section", charStart: 20, charEnd: 37, vector: axis(1) },
    ]);
    const kwChunk = s.searchBookFts("L", 1, "zebra", 1)[0]!.chunkId;
    const vecChunk = s.searchBook("L", 1, axis(1), 1)[0]!.chunkId;
    expect([s.searchLibraryFts("L", "zebra", 1)[0]!.chunkId, s.searchLibrary("L", axis(1), 1)[0]!.chunkId]).toEqual([
      kwChunk,
      vecChunk,
    ]);
  });
});

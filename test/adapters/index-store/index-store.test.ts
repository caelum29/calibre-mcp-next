// Writing and searching an Index on node:sqlite (#989): a Book is written, replaced and removed, and both halves find
// its Chunks over every Book, some, one and none.
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { openIndex } from "../../../src/adapters/index-store/open-index.js";
import { createSqliteIndexStore } from "../../../src/adapters/index-store/sqlite-index-store.js";
import { createSystemClock } from "../../../src/adapters/runtime/system-clock.js";
import { decodeVector } from "../../../src/adapters/index-store/vector-blob.js";
import type { SearchScope } from "../../../src/app/ports/index-store.js";
import { hashEmbedder, hashVector } from "../../fakes/hash-embedder.js";
import {
  connectionFiles,
  indexedBook,
  memoryIndexStore,
  queryFor,
  type TestIndexStore,
  valueOf,
  withWrites,
} from "../../fakes/indexed-books.js";

const LIB = "Test_Lib";

const LAMPS = indexedBook({
  bookId: 3,
  title: "Harbour Lights",
  authors: ["Ann Keeper", "Bo Ray"],
  year: 1987,
  format: "pdf",
  versions: { textRules: 7 },
  places: {
    sections: [{ title: "Lamps", level: 1, charStart: 0, charEnd: 60, parent: null, frontMatter: false }],
    frontMatterEnd: 0,
    pageStarts: [0, 30],
  },
  chunks: ["the lamp burns whale oil", "a lens turns the lamp beam"],
});
const STORMS = indexedBook({ bookId: 1, title: "Storms", chunks: ["the gale broke a lamp", "the tide fell"] });
const KNOTS = indexedBook({ bookId: 2, title: "Knots", chunks: ["the bowline holds", "the reef knot slips"] });

let store: TestIndexStore;
beforeEach(() => {
  store = memoryIndexStore();
  for (const book of [LAMPS, STORMS, KNOTS]) store.replaceBook(LIB, book);
});
afterEach(() => store.close());

const byVector = (scope: SearchScope, text: string, depth = 10) =>
  valueOf(store.findByVector(LIB, { scope, vector: hashVector(text), depth }));
const byWords = (scope: SearchScope, text: string, depth = 10) =>
  valueOf(store.findByWords(LIB, { scope, query: queryFor(store, LIB, text), depth }));
const count = (scope: SearchScope, text: string) =>
  valueOf(store.countWords(LIB, { scope, query: queryFor(store, LIB, text) }));
const twin = (bookId: number) => indexedBook({ bookId, title: "Twin", chunks: ["kelp kelp", "kelp kelp"] });
const found = (hits: { bookId: number; text: string }[]) => hits.map(({ bookId, text }) => [bookId, text]);

describe("the vector half", () => {
  it("ranks every Book of the Library by its best Chunk", () => {
    const hits = byVector("library", "the gale broke a lamp");
    expect(found(hits).slice(0, 2)).toEqual([
      [1, "the gale broke a lamp"],
      [3, "a lens turns the lamp beam"],
    ]);
    expect(hits.map(({ bookId }) => bookId).toSorted((a, b) => a - b)).toEqual([1, 2, 3]);
    expect(hits[0]?.score).toBeCloseTo(1, 6);
  });

  it("ranks only the Books of a Selection, and none of an empty one", () => {
    const query = "the gale broke a lamp";
    expect(byVector({ bookIds: [3, 2] }, query).map(({ bookId }) => bookId)).toEqual([3, 2]);
    expect(byVector({ bookIds: [] }, query)).toEqual([]);
    expect(byVector({ bookIds: [404] }, query)).toEqual([]);
  });

  it("ranks the Chunks inside one Book", () => {
    expect(found(byVector({ bookId: 3 }, "whale oil"))).toEqual([
      [3, "the lamp burns whale oil"],
      [3, "a lens turns the lamp beam"],
    ]);
    expect(byVector({ bookId: 3 }, "whale oil", 1)).toHaveLength(1);
    expect(byVector({ bookId: 404 }, "whale oil")).toEqual([]);
  });
});

describe("the keyword half", () => {
  it("finds every Book that has the word, in any form of it", () => {
    expect(
      byWords("library", "lamps")
        .map(({ bookId }) => bookId)
        .toSorted((a, b) => a - b),
    ).toEqual([1, 3]);
  });

  it("finds a Book by its title and its authors", () => {
    expect(byWords("library", "harbour").map(({ bookId }) => bookId)).toEqual([3]);
    expect(byWords("library", "keeper").map(({ bookId }) => bookId)).toEqual([3]);
  });

  it("finds only the Books of a Selection, and none of an empty one", () => {
    expect(byWords({ bookIds: [1, 2] }, "lamps").map(({ bookId }) => bookId)).toEqual([1]);
    expect(byWords({ bookIds: [] }, "lamps")).toEqual([]);
  });

  it("finds the Chunks inside one Book", () => {
    expect(byWords({ bookId: 3 }, "lamps").map(({ bookId }) => bookId)).toEqual([3, 3]);
    expect(byWords({ bookId: 3 }, "lamps", 1)).toHaveLength(1);
    expect(byWords({ bookId: 2 }, "lamps")).toEqual([]);
  });

  it("finds nothing for a word no Book has, and for a query without words", () => {
    expect(byWords("library", "submarine")).toEqual([]);
    expect(byWords("library", " ?! ")).toEqual([]);
  });
});

describe("a hit", () => {
  it("has the Chunk, its two spans and what an answer says of its Book", () => {
    const text = '[image #0: page 1, "A lamp"]\nthe wick';
    store.replaceBook(LIB, {
      ...LAMPS,
      chunks: [
        {
          text,
          cleanText: "the wick",
          charStart: 40,
          charEnd: 48,
          marked: { start: 40, end: 77 },
          matterKind: "front",
          stems: "image wick",
          vector: hashVector(text),
        },
      ],
    });
    const hit = {
      bookId: 3,
      text,
      matter: "front",
      charStart: 40,
      charEnd: 48,
      marked: { start: 40, end: 77 },
      book: {
        title: "Harbour Lights",
        authors: ["Ann Keeper", "Bo Ray"],
        year: 1987,
        format: "pdf",
        textRulesVersion: 7,
        places: LAMPS.places,
      },
    };
    expect(byVector({ bookId: 3 }, "wick")).toEqual([expect.objectContaining(hit)]);
    expect(byWords({ bookIds: [3] }, "wick")).toEqual([expect.objectContaining(hit)]);
  });

  it("has the text of its Chunk without the Figure markers beside the one with them", () => {
    const [plain, marked] = indexedBook({ bookId: 3, chunks: ["the wick", '[image #0: "A lamp"]\nthe lens'] }).chunks;
    store.replaceBook(LIB, { ...LAMPS, chunks: [plain!, { ...marked!, cleanText: "the lens" }] });
    const textsOf = (hits: ReturnType<typeof byWords>) => hits.map(({ text, cleanText }) => [text, cleanText]);
    expect(textsOf(byWords({ bookId: 3 }, "wick"))).toEqual([["the wick", "the wick"]]);
    expect(textsOf(byWords({ bookId: 3 }, "lens"))).toEqual([['[image #0: "A lamp"]\nthe lens', "the lens"]]);
    expect(textsOf(byVector({ bookIds: [3] }, "the lens"))).toEqual([['[image #0: "A lamp"]\nthe lens', "the lens"]]);
  });

  it("is the same unit in both halves", () => {
    const [word] = byWords({ bookId: 3 }, "whale");
    const [vector] = byVector({ bookIds: [3, 1] }, "the lamp burns whale oil");
    expect(word?.unitId).toBe(vector?.unitId);
  });
});

describe("equal scores", () => {
  it("order Books by their id, as a number, and not by when they were written", () => {
    for (const bookId of [10, 9, 30]) store.replaceBook(LIB, twin(bookId));
    for (const scope of ["library", { bookIds: [30, 9, 10] }] as const) {
      expect(byWords(scope, "kelp").map(({ bookId }) => bookId)).toEqual([9, 10, 30]);
      expect(byVector(scope, "kelp", 3).map(({ bookId }) => bookId)).toEqual([9, 10, 30]);
    }
  });

  it("order the Chunks of a Book as they stand in it", () => {
    store.replaceBook(LIB, twin(10));
    expect(byWords({ bookId: 10 }, "kelp").map(({ charStart }) => charStart)).toEqual([0, 9]);
    expect(byVector({ bookId: 10 }, "kelp").map(({ charStart }) => charStart)).toEqual([0, 9]);
  });
});

describe("a Book is written whole", () => {
  it("nothing of the earlier version is found once it is replaced", () => {
    byVector("library", "whale oil"); // the vectors of the earlier version are in memory now
    store.replaceBook(LIB, indexedBook({ bookId: 3, title: "Beacons", chunks: ["a fire on the hill"] }));
    expect(byWords("library", "whale harbour keeper")).toEqual([]);
    expect(found(byVector({ bookId: 3 }, "whale oil"))).toEqual([[3, "a fire on the hill"]]);
    expect(byWords("library", "beacons").map(({ book }) => book.title)).toEqual(["Beacons"]);
  });

  it("a removed Book is in neither half, and an unknown id is no failure", () => {
    byVector("library", "whale oil");
    store.removeBooks(LIB, [3, 404]);
    expect(byWords("library", "lamps").map(({ bookId }) => bookId)).toEqual([1]);
    expect(
      byVector("library", "whale oil")
        .map(({ bookId }) => bookId)
        .toSorted((a, b) => a - b),
    ).toEqual([1, 2]);
  });

  it("a write that fails half-way leaves the Book as it was", () => {
    const before = [byWords({ bookId: 3 }, "lamps"), byVector({ bookId: 3 }, "whale oil")];
    // a text that is null breaks a rule of its table, after the Book and its first Chunk were written
    const broken = LAMPS.chunks.map((chunk) => Object.assign({}, chunk, { text: null }));
    const next = indexedBook({ bookId: 3, title: "Beacons", chunks: ["a lamp on the hill"] });
    expect(() => store.replaceBook(LIB, { ...next, chunks: [...next.chunks, ...broken] })).toThrow(/NOT NULL/);
    expect([byWords({ bookId: 3 }, "lamps"), byVector({ bookId: 3 }, "whale oil")]).toEqual(before);
  });

  it("refuses a vector of another length than the embedder's", () => {
    const short = indexedBook({ bookId: 4, chunks: [{ text: "short", vector: new Float32Array(10) }] });
    expect(() => store.replaceBook(LIB, short)).toThrow(/384/);
    expect(byWords("library", "short")).toEqual([]);
  });

  it("keeps each Library to itself", () => {
    store.replaceBook("Other_Lib", indexedBook({ bookId: 3, chunks: ["coral"] }));
    expect(byWords("library", "coral")).toEqual([]);
    expect(byWords("library", "whale").map(({ bookId }) => bookId)).toEqual([3]);
  });
});

describe("counts per query word", () => {
  it("says in how many Books of the scope a word occurs, with 0 for one that no Book has", () => {
    expect(count("library", "lamps submarine the")).toEqual([
      { word: "lamps", books: 2 },
      { word: "submarine", books: 0 },
      { word: "the", books: 3 },
    ]);
    expect(count({ bookIds: [2, 3] }, "lamps")).toEqual([{ word: "lamps", books: 1 }]);
    expect(count({ bookId: 2 }, "lamps")).toEqual([{ word: "lamps", books: 0 }]);
    expect(count({ bookIds: [] }, "lamps")).toEqual([{ word: "lamps", books: 0 }]);
  });

  it("counts an identifier as it is written, beside the words in it", () => {
    store.replaceBook(LIB, indexedBook({ bookId: 5, chunks: ["compiled with C++.", "vitamin c"] }));
    store.replaceBook(LIB, indexedBook({ bookId: 6, chunks: ["plan c"] }));
    expect(count("library", "c++")).toEqual([
      { word: "c", books: 2 },
      { word: "c++", books: 1 },
    ]);
  });
});

describe("languages", () => {
  it("are those the Books were stemmed in, with undefined for a Book that has none", () => {
    store.replaceBook(LIB, indexedBook({ bookId: 4, language: "uk", chunks: ["програмування"] }));
    expect(valueOf(store.languages(LIB))).toEqual(new Set([undefined, "uk"]));
    expect(byWords("library", "програмуванням").map(({ bookId }) => bookId)).toEqual([4]);
  });
});

describe("an Index that two processes use", () => {
  let dir: string;
  let writer: TestIndexStore;
  let reader: TestIndexStore;
  let decoded = 0;
  const files = connectionFiles((libraryId) =>
    openIndex(join(dir, "test.sqlite"), { libraryId, embedder: hashEmbedder.description }),
  );
  const open = (decode = decodeVector) =>
    withWrites(createSqliteIndexStore({ files, clock: createSystemClock(), decode }));

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "index-store-"));
    writer = open();
    for (const book of [LAMPS, STORMS, KNOTS]) writer.replaceBook(LIB, book);
    reader = open((blob, dimension) => {
      decoded++;
      return decodeVector(blob, dimension);
    });
  });
  afterEach(() => {
    writer.close();
    reader.close();
    rmSync(dir, { recursive: true, force: true });
  });

  /** The Books found, and how many vectors the search decoded for it. */
  const search = (text: string) => {
    decoded = 0;
    const hits = valueOf(reader.findByVector(LIB, { scope: "library", vector: hashVector(text), depth: 1 }));
    return { first: hits[0]?.text, decoded };
  };

  it("a search sees what the other one wrote, and decodes the Book that changed only", () => {
    expect(search("whale oil")).toEqual({ first: "the lamp burns whale oil", decoded: 6 });
    expect(search("whale oil")).toEqual({ first: "the lamp burns whale oil", decoded: 0 });
    writer.replaceBook(LIB, indexedBook({ bookId: 2, chunks: ["whale oil", "whale bone", "amber"] }));
    expect(search("whale oil")).toEqual({ first: "whale oil", decoded: 3 });
  });

  it("a removed Book costs no decoding", () => {
    search("whale oil");
    writer.removeBooks(LIB, [3]);
    expect(search("the gale broke a lamp")).toEqual({ first: "the gale broke a lamp", decoded: 0 });
  });
});

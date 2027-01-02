// A seeded library with uneven Chunk counts and repeated vectors (ties inside and across Books), and the plain ranking
// that the vector half must equal: sort every Chunk, then take the first per Book. Ported from the Old server's
// test/semantic/vector-oracle-fixture.ts.
import { type Candidate, l2normalize, topK } from "../../../src/domain/ranking/vector.js";
import { EMBED_DIM } from "./old-store.js";

/** A random number generator with a seed: mulberry32. */
export function mulberry32(seed: number): () => number {
  let a = seed;
  return () => {
    a = (a + 0x6d_2b_79_f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4_294_967_296;
  };
}

/** An item of `list` that `rand` picks. */
function pick<T>(list: readonly T[], rand: () => number): T {
  const item = list[Math.floor(rand() * list.length)];
  if (item === undefined) throw new Error("nothing to pick from");
  return item;
}

/** One book of the seeded library: its id and its chunk vectors in chunk order. */
export interface SeededBook {
  bookId: number;
  vectors: Float32Array[];
}

/** A random unit vector from `rand`. */
export function randomUnit(rand: () => number): Float32Array {
  return l2normalize(Float32Array.from({ length: EMBED_DIM }, () => rand() * 2 - 1));
}

/**
 * `bookCount` books on non-contiguous ids with 1–`maxChunks` chunks each. About one chunk in
 * eight reuses an earlier vector (same book or another), and every seventh book is a full copy
 * of an earlier book, so equal best scores happen within and across books; every fifth book
 * (from the second) ends with a copy of its first vector.
 */
export function seededLibrary(seed: number, bookCount = 56, maxChunks = 24): SeededBook[] {
  const rand = mulberry32(seed);
  const pool: Float32Array[] = [];
  const books: SeededBook[] = [];
  const vectorsOf = (b: number): Float32Array[] => {
    if (b > 0 && b % 7 === 0) return pick(books, rand).vectors.map((v) => v.slice());
    const vectors = Array.from({ length: 1 + Math.floor(rand() * maxChunks) }, () => {
      const reuse = pool.length > 0 && rand() < 0.125;
      const v = reuse ? pick(pool, rand).slice() : randomUnit(rand);
      pool.push(v);
      return v;
    });
    // a sure within-book tie at its first vector
    return b % 5 === 1 ? [...vectors, ...vectors.slice(0, 1)] : vectors;
  };
  for (let b = 0; b < bookCount; b++) {
    const bookId = 3 + b * 2 + (b % 5 === 0 ? 1 : 0); // gaps and odd steps, never sequential
    books.push({ bookId, vectors: vectorsOf(b) });
  }
  return books;
}

/**
 * Queries for a seeded library: random directions, exact copies of stored vectors, and the second
 * book's first vector — that book's best score then ties between its first and last chunk.
 */
export function seededQueries(seed: number, books: SeededBook[]): Float32Array[] {
  const rand = mulberry32(seed ^ 0x9e_37_79_b9);
  const all = books.flatMap((b) => b.vectors);
  return [
    randomUnit(rand),
    randomUnit(rand),
    randomUnit(rand),
    pick(all, rand),
    pick(all, rand),
    ...books.slice(1, 2).flatMap(({ vectors }) => vectors.slice(0, 1)),
  ];
}

export interface OracleHit {
  bookId: number;
  chunkId: number;
  score: number;
}

const ranked = (query: Float32Array, cands: Candidate[], k: number): OracleHit[] =>
  topK(query, cands, k).map(({ bookId, unitId, score }) => ({ bookId, chunkId: unitId, score }));

// The arguments come as one list, as more than three parameters are an error here and the ported assertions have four.

/** Library scope: full sort of every candidate, then the first chunk per book. */
export function oracleLibrary(
  ...[query, cands, k, allow]: [Float32Array, Candidate[], number, ReadonlySet<number>?]
): OracleHit[] {
  const pool = allow === undefined ? cands : cands.filter((c) => allow.has(c.bookId));
  const best = new Map<number, OracleHit>();
  for (const h of ranked(query, pool, Number.MAX_SAFE_INTEGER)) {
    if (!best.has(h.bookId)) best.set(h.bookId, h);
    if (best.size >= k) break;
  }
  return [...best.values()];
}

/** Book scope: topK over that book's candidates. */
export function oracleBook(...[query, cands, bookId, k]: [Float32Array, Candidate[], number, number]): OracleHit[] {
  const ofBook = cands.filter((c) => c.bookId === bookId);
  return ranked(query, ofBook, k);
}

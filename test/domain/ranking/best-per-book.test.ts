// One Chunk stands for each Book (calibre-mcp #605, #692): its best body Chunk, else its best other one,
// and the list runs to the k-th body Book.
import { describe, expect, it } from "vitest";
import { bestPerBook } from "../../../src/domain/ranking/best-per-book.js";
import type { ScoredChunk } from "../../../src/domain/ranking/hits.js";
import { byBm25, byCosine } from "../../../src/domain/ranking/tie-order.js";

const body = (bookId: number, unitId: number, score: number): ScoredChunk => ({ bookId, unitId, score });
const index = (bookId: number, unitId: number, score: number): ScoredChunk => ({
  ...body(bookId, unitId, score),
  matter: "back_index",
});
const units = (chunks: ScoredChunk[]) => chunks.map((c) => c.unitId);

describe("bestPerBook", () => {
  it("keeps each book's best chunk, books by that chunk", () => {
    const chunks = [body(1, 11, 0.5), body(1, 12, 0.8), body(2, 21, 0.9), body(2, 22, 0.1)];
    expect(units(bestPerBook(chunks, byCosine, 10))).toEqual([21, 12]);
  });

  it("prefers a book's body chunk to a better index page", () => {
    expect(units(bestPerBook([index(1, 11, 0.99), body(1, 12, 0.2)], byCosine, 10))).toEqual([12]);
  });

  it("falls back to the best other chunk of a book without body text, at the place of its score", () => {
    const chunks = [body(1, 11, 0.9), index(2, 21, 0.7), index(2, 22, 0.8), body(3, 31, 0.5)];
    expect(units(bestPerBook(chunks, byCosine, 10))).toEqual([11, 22, 31]);
  });

  it("counts only body books towards k, and ends at the last of them", () => {
    const chunks = [index(1, 11, 0.9), body(2, 21, 0.8), index(3, 31, 0.7), body(4, 41, 0.6), index(5, 51, 0.5)];
    expect(units(bestPerBook(chunks, byCosine, 1))).toEqual([11, 21]);
    expect(units(bestPerBook(chunks, byCosine, 2))).toEqual([11, 21, 31, 41]);
    expect(units(bestPerBook(chunks, byCosine, 3))).toEqual([11, 21, 31, 41, 51]);
  });

  it("gives one body book for a k below 1", () => {
    expect(units(bestPerBook([body(1, 11, 0.9), body(2, 21, 0.8)], byCosine, 0))).toEqual([11]);
  });

  it("keeps the lowest chunk of a book's equal scores, in whatever order they come", () => {
    expect(units(bestPerBook([body(1, 12, 0.5), body(1, 11, 0.5)], byCosine, 10))).toEqual([11]);
  });

  it("reads bm25 as better the lower it is", () => {
    const chunks = [body(1, 11, -2), body(1, 12, -7), body(2, 21, -5)];
    expect(units(bestPerBook(chunks, byBm25, 10))).toEqual([12, 21]);
  });

  it("returns [] for no chunks", () => {
    expect(bestPerBook([], byCosine, 10)).toEqual([]);
  });
});

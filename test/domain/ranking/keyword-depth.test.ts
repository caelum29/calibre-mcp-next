// How many Chunks the keyword half reads before the best one of each Book is picked.
import { describe, expect, it } from "vitest";
import { keywordChunkDepth } from "../../../src/domain/ranking/ranking.js";

describe("keywordChunkDepth", () => {
  it.each([
    { books: 1, chunks: 200 },
    { books: 10, chunks: 200 },
    { books: 11, chunks: 220 },
    { books: 50, chunks: 1000 },
  ])("$books books → $chunks chunks", ({ books, chunks }) => {
    expect(keywordChunkDepth(books)).toBe(chunks);
  });
});

// Where Front matter and back matter stand (calibre-mcp #605): strong kinds (index, copyright, contents)
// take no rerank pair and follow the reranked hits; weak kinds (bibliography, prose front) are reranked,
// then placed after the body Books when several Books are searched; without a rerank every other kind
// follows the body hits.
import { describe, expect, it } from "vitest";
import type { MatterKind } from "../../../src/domain/outline/matter-kind.js";
import { bestPerBook } from "../../../src/domain/ranking/best-per-book.js";
import { byBm25, byCosine } from "../../../src/domain/ranking/tie-order.js";
import { hitOf, rank } from "./rank.js";

const TOC = ["Contents", "1 Basics ........ 1", "2 Retrieval ........ 21", "3 Rerankers ........ 45"].join("\n");
const PREFACE = [
  "Using Code Examples",
  "Supplemental material (code examples, exercises, and so on) is available for download",
  "from the book's GitHub repository, where each chapter has its own folder of notebooks",
  "that you can run locally; if you find a problem, please open an issue on the repository.",
].join("\n");

/** A score, with the Matter kind of text that is not body. */
type Found = number | [score: number, matter: MatterKind];
const foundOf = (found: Found) =>
  typeof found === "number" ? { score: found } : { score: found[0], matter: found[1] };
const lh = (book: number, body: string, found: Found) => hitOf({ book }, body, foundOf(found));
const bh = (unit: number, body: string, found: Found) => hitOf({ book: 1, unit }, body, foundOf(found));

type Mode = "hybrid" | "vector" | "keyword";
const lib = (mode: Mode, limit = 10) => ({ mode, scope: "books", limit }) as const;
const inBook = (mode: Mode, limit = 10) => ({ mode, scope: "passages", limit }) as const;

describe("library scope (#605)", () => {
  // b2 is represented by an index page (strong), b3 by a bibliography (weak).
  const VEC = [
    lh(1, "B1", 0.9),
    lh(2, "IDX2", [0.95, "back_index"]),
    lh(3, "BIB3", [0.85, "back_biblio"]),
    lh(4, "B4", 0.8),
  ];

  it("a strong-kind representative never reaches the reranker", () => {
    const { calls } = rank({ vector: VEC }, lib("vector"), { B1: 0.3, B4: 0.6, BIB3: 0.99, IDX2: 0.99 });
    expect(calls).toEqual([["B1", "BIB3", "B4"]]);
  });

  it("body books by rerank score, then weak books, then strong books in fused order", () => {
    const r = rank({ vector: VEC }, lib("vector"), { B1: 0.3, B4: 0.6, BIB3: 0.99 });
    expect(r.hits.map((h) => [h.hit.bookId, h.rerankScore])).toEqual([
      [4, 0.6],
      [1, 0.3],
      [3, 0.99],
      [2, undefined],
    ]);
  });

  it("strong books keep their fused order among themselves after the reranked hits", () => {
    const vector = [lh(5, "OTHER5", [0.99, "back_other"]), lh(1, "B1", 0.9), lh(2, "IDX2", [0.95, "back_index"])];
    const r = rank({ vector }, lib("vector"), { B1: 0.3 });
    expect(r.hits.map((h) => h.hit.bookId)).toEqual([1, 5, 2]);
  });

  it("without a rerank (keyword mode) every non-body book follows the body books, fused order kept", () => {
    const keyword = [
      lh(2, "IDX2", [-9, "back_index"]),
      lh(1, "B1", -8),
      lh(3, "BIB3", [-7, "back_biblio"]),
      lh(4, "B4", -6),
    ];
    const r = rank({ keyword }, lib("keyword"), {});
    expect(r.hits.map((h) => h.hit.bookId)).toEqual([1, 4, 2, 3]);
    expect([r.reranked, r.calls]).toEqual([false, []]);
  });

  it("a weak book past the pair cap follows the body books there, and a strong one comes last", () => {
    const body = Array.from({ length: 30 }, (_, i) => lh(i + 1, `B${i + 1}`, 0.9));
    const rest = [lh(31, "IDX31", [0.7, "back_index"]), lh(32, "BIB32", [0.6, "back_biblio"]), lh(33, "B33", 0.5)];
    const r = rank({ vector: [...body, ...rest] }, lib("vector", 33), {});
    expect(r.hits.slice(30).map((h) => h.hit.bookId)).toEqual([33, 32, 31]);
  });
});

describe("book scope (#605)", () => {
  // the preface answers (0.99) among body hits at ≤ 0.05
  const VEC = [
    bh(1, TOC, [0.9, "front"]),
    bh(2, PREFACE, [0.85, "front"]),
    bh(9, "abstraction, 12\nagents, 101\nattention, 289", [0.8, "back_index"]),
    bh(5, "ch. 7 intro", 0.7),
    bh(6, "ch. 1 intro", 0.6),
  ];
  const SCORES = { [PREFACE]: 0.99, "ch. 7 intro": 0.046, "ch. 1 intro": 0.009, [TOC]: 0.9 };

  it("the prose preface keeps its rerank position at rank 1; contents and index pages follow the body hits", () => {
    const r = rank({ vector: VEC }, inBook("vector"), SCORES);
    expect(r.hits.map((h) => h.hit.unitId)).toEqual([2, 5, 6, 1, 9]);
  });

  it("contents and index pages take no rerank pair", () => {
    const { calls } = rank({ vector: VEC }, inBook("vector"), SCORES);
    expect(calls).toEqual([[PREFACE, "ch. 7 intro", "ch. 1 intro"]]);
  });

  it("keyword mode partitions every non-body passage after the body passages", () => {
    const keyword = VEC.map((h) => ({ ...h, score: -h.score }));
    const r = rank({ keyword }, inBook("keyword"), SCORES);
    expect(r.hits.map((h) => h.hit.unitId)).toEqual([5, 6, 1, 2, 9]);
  });

  it("past the pair cap a contents page follows a later body passage", () => {
    const body = Array.from({ length: 30 }, (_, i) => bh(i + 1, `c${i + 1}`, 0.9));
    const r = rank({ vector: [...body, bh(31, TOC, [0.7, "front"]), bh(32, "c32", 0.6)] }, inBook("vector", 32), {});
    expect(r.hits.slice(30).map((h) => h.hit.unitId)).toEqual([32, 31]);
  });
});

// Book 1 holds only an index page, the closest chunk in both halves.
const chunks = (scores: readonly [number, number, number]) => [
  lh(1, "kiwi kiwi kiwi kiwi, 12, 45", [scores[0], "back_index"]),
  lh(2, "kiwi vines grow on a trellis in a sunny garden", scores[1]),
  lh(3, "kiwi fruit ripens slowly after picking in the autumn months", scores[2]),
];

const vectorHalf = (k: number) => bestPerBook(chunks([0.99, 0.8, 0.7]), byCosine, k);

describe("non-body fallbacks never displace body books at the limit (#605 review)", () => {
  it("vector half: a limit of 2 returns both body books", () => {
    const r = rank({ vector: vectorHalf(2) }, lib("vector", 2));
    expect(r.hits.map((h) => h.hit.bookId)).toEqual([2, 3]);
  });

  it("keyword half: a limit of 2 returns both body books", () => {
    const r = rank({ keyword: bestPerBook(chunks([-3, -2, -1]), byBm25, 2) }, lib("keyword", 2));
    expect(r.hits.map((h) => h.hit.bookId).sort((a, b) => a - b)).toEqual([2, 3]);
  });

  it("with room left, the fallback book follows the body books", () => {
    const r = rank({ vector: vectorHalf(3) }, lib("vector", 3));
    expect(r.hits.map((h) => h.hit.bookId)).toEqual([2, 3, 1]);
  });

  // Without a reranker the fused list is cut to the limit first; with one that fails, 30 items are there.
  it("hybrid: an index page takes a body book's place only when no reranker is there", () => {
    const halves = { vector: vectorHalf(50) };
    expect(rank(halves, lib("hybrid", 2)).hits.map((h) => h.hit.bookId)).toEqual([2, 1]);
    expect(rank(halves, lib("hybrid", 2), "fails").hits.map((h) => h.hit.bookId)).toEqual([2, 3]);
  });
});

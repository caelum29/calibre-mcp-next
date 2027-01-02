// When a result is a weak match: the cosine floor 0.78 (not for Figures) and the rerank floor 0.3, each
// strict "<", over the hits as they are shown (calibre-mcp #366, #605, #678).
import { describe, expect, it } from "vitest";
import { hitOf, rank } from "./rank.js";

const SCOPES = ["books", "passages", "figures"] as const;
type Scope = (typeof SCOPES)[number];

type Row = [cosines: number[], rerank: number | undefined, max: number, expected: Record<Scope, boolean>];
const ALL_OK = { books: false, passages: false, figures: false };
const ALL_LOW = { books: true, passages: true, figures: true };
const COSINE_LOW = { books: true, passages: true, figures: false };
const CASES: Row[] = [
  [[0.9], 0.5, 0.9, ALL_OK],
  [[0.9], 0.2, 0.9, ALL_LOW],
  [[0.7], 0.5, 0.7, COSINE_LOW],
  [[0.7], 0.2, 0.7, ALL_LOW],
  [[0.9], undefined, 0.9, ALL_OK],
  [[0.7], undefined, 0.7, COSINE_LOW],
  // exactly at the cosine floor / the rerank floor: not low (a "<" turned "<=" would flip these)
  [[0.78], 0.5, 0.78, ALL_OK],
  [[0.9], 0.3, 0.9, ALL_OK],
  // several hits: confidence follows the BEST cosine, wherever it sits (Math.max, not first/min)
  [[0.7, 0.9], 0.5, 0.9, ALL_OK],
  [[0.9, 0.7], 0.5, 0.9, ALL_OK],
  [[0.7, 0.6], undefined, 0.7, COSINE_LOW],
];

const unitsOf = (cosines: number[]) => cosines.map((score, i) => hitOf({ book: i + 1 }, "b", { score }));
const request = (scope: Scope, limit: number) => ({ mode: "vector", scope, limit }) as const;

describe("low confidence", () => {
  it.each(
    CASES.flatMap(([cosines, rerank, max, expected]) =>
      SCOPES.map((scope) => ({ scope, cosines, rerank, max, expected: expected[scope] })),
    ),
  )(
    "$scope: cosines $cosines, rerank $rerank → max $max, low $expected",
    ({ scope, cosines, rerank, max, expected }) => {
      const scores = rerank === undefined ? undefined : { b: rerank };
      const r = rank({ vector: unitsOf(cosines) }, request(scope, cosines.length), scores);
      expect({ maxCosine: r.maxCosine, maxRerank: r.maxRerank, low: r.lowConfidence }).toEqual({
        maxCosine: max,
        maxRerank: rerank,
        low: expected,
      });
    },
  );

  // No rerank score is claimed when the reranker fails, so confidence rests on the cosine half alone.
  it.each([
    ["books", 0.9, false],
    ["books", 0.7, true],
    ["passages", 0.9, false],
    ["passages", 0.7, true],
    ["figures", 0.9, false],
    ["figures", 0.7, false],
  ] as const)("%s: a failing reranker, cosine %s → low %s, no maxRerank", (scope, cosine, expected) => {
    const r = rank({ vector: unitsOf([cosine]) }, request(scope, 1), "fails");
    expect({ reranked: r.reranked, maxRerank: r.maxRerank, low: r.lowConfidence }).toEqual({
      reranked: false,
      maxRerank: undefined,
      low: expected,
    });
  });

  it("nothing found is no weak match, and no rerank", () => {
    expect(rank({}, { mode: "hybrid", scope: "books", limit: 10 }, {})).toEqual({
      hits: [],
      reranked: false,
      lowConfidence: false,
      calls: [],
    });
  });

  it("has no maximum of a score that no hit has", () => {
    const r = rank({}, { mode: "hybrid", scope: "books", limit: 10 }, {});
    expect(r).not.toHaveProperty("maxCosine");
    expect(r).not.toHaveProperty("maxRerank");
  });

  it("only the hits shown count", () => {
    const vector = [0.9, 0.7].map((score, i) => hitOf({ book: i + 1 }, `c${i + 1}`, { score }));
    const r = rank({ vector }, request("books", 1), { c1: 0.1, c2: 0.2 });
    expect([r.hits.map((h) => h.hit.bookId), r.maxCosine, r.maxRerank]).toEqual([[2], 0.7, 0.2]);
  });
});

const bibliography = (book: number) => hitOf({ book, unit: 20 }, "BIB2", { score: 0.88, matter: "back_biblio" });

describe("confidence after the matter placement (#605 review)", () => {
  const B1 = hitOf({ book: 1, unit: 10 }, "B1", { score: 0.9 });

  it("maxRerank comes from the body tier shown first, not from a weak book placed after it", () => {
    const vector = [B1, bibliography(2)];
    const r = rank({ vector }, request("books", 5), { B1: 0.001, BIB2: 0.99 });
    expect([r.hits.map((h) => h.hit.bookId), r.maxRerank, r.lowConfidence]).toEqual([[1, 2], 0.001, true]);
  });

  it("inside one book the weak passage counts, since it keeps its place", () => {
    const vector = [B1, bibliography(1)];
    const r = rank({ vector }, request("passages", 5), { B1: 0.001, BIB2: 0.99 });
    expect([r.hits.map((h) => h.hit.body), r.maxRerank, r.lowConfidence]).toEqual([["BIB2", "B1"], 0.99, false]);
  });

  it("a result of only strong front/back matter is still reranked and flagged low-confidence", () => {
    const vector = [
      hitOf({ book: 1 }, "Copyright © 2026. All rights reserved. ISBN 978-1", { score: 0.9986, matter: "back_other" }),
    ];
    const r = rank({ vector }, request("books", 5), {});
    expect([r.reranked, r.maxRerank, r.lowConfidence]).toEqual([true, 0.1, true]);
  });
});

describe("lowConfidence after #604's keyword candidate (#678)", () => {
  // Book 1: vector chunk V1 (cosine 0.9, rerank 0.001); keyword chunk K1 (rerank 0.9).
  const vector = [hitOf({ book: 1, unit: 10 }, "V1", { score: 0.9 })];
  const scores = { V1: 0.001, K1: 0.9 };
  const hybrid = { mode: "hybrid", scope: "books", limit: 10 } as const;

  it("without a second candidate the weak rerank marks the result low-confidence", () => {
    const r = rank({ vector }, hybrid, scores);
    expect([r.lowConfidence, r.maxRerank, r.maxCosine]).toEqual([true, 0.001, 0.9]);
  });

  it("the keyword chunk's 0.9 becomes maxRerank and flips lowConfidence to false", () => {
    const keyword = [hitOf({ book: 1, unit: 11 }, "K1", { score: -5 })];
    const r = rank({ vector, keyword }, hybrid, scores);
    expect([r.lowConfidence, r.maxRerank, r.maxCosine, r.hits[0]!.hit.body]).toEqual([false, 0.9, 0.9, "K1"]);
  });
});

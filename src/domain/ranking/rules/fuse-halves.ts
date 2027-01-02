// Hybrid ranking: both halves fused into one list, with the candidates each item brings to the rerank.
import type { Halves, Hit, RankedHit, RankingRequest } from "../hits.js";
import { byPlace } from "../tie-order.js";
import { forwardDepth } from "./depth.js";
import { rrfFuse } from "./fusion.js";
import { isBody } from "./matter-tier.js";

// Each second candidate takes a pair, so giving every Book one would halve the Books the reranker sees.
const SECOND_CANDIDATE_BOOKS = 5;

/** A fused item; `second` is the keyword half's Chunk of the same Book, another candidate for the rerank. */
export interface Fused<H> extends RankedHit<H> {
  second?: H;
}

const withCosine = <H extends Hit>(hit: H): Fused<H> => ({ hit, cosine: hit.score });

/** The keyword Chunk to rerank beside a Book's vector Chunk: another Chunk, and both of them body text. */
function secondCandidate<H extends Hit>(vector: H, keyword: H | undefined): { second?: H } {
  if (keyword === undefined || keyword.unitId === vector.unitId) return {};
  return isBody(vector) && isBody(keyword) ? { second: keyword } : {};
}

function fuseHalves<H extends Hit>({ vector, keyword }: Halves<H>, request: RankingRequest): Fused<H>[] {
  const perBook = request.scope === "books";
  const idOf = (hit: H): number => (perBook ? hit.bookId : hit.unitId);
  const seconds = new Map(perBook ? keyword.slice(0, SECOND_CANDIDATE_BOOKS).map((hit) => [hit.bookId, hit]) : []);
  const items = new Map<number, Fused<H>>(keyword.map((hit) => [idOf(hit), { hit }]));
  // set after the keyword half: the vector hit stands for an item that both halves found
  for (const hit of vector) {
    items.set(idOf(hit), { ...withCosine(hit), ...secondCandidate(hit, seconds.get(hit.bookId)) });
  }
  return rrfFuse([vector.map(idOf), keyword.map(idOf)])
    .flatMap(({ id, score }) => {
      const item = items.get(id);
      return item === undefined ? [] : [{ item, score }];
    })
    .toSorted((a, b) => b.score - a.score || byPlace(a.item.hit, b.item.hit))
    .slice(0, forwardDepth(request))
    .map(({ item }) => item);
}

/** What the halves found as one list; in a mode of one half, that half as it stands. */
export function rankHalves<H extends Hit>(halves: Halves<H>, request: RankingRequest): Fused<H>[] {
  if (request.mode === "vector") return halves.vector.map(withCosine);
  if (request.mode === "keyword") return halves.keyword.map((hit) => ({ hit }));
  return fuseHalves(halves, request);
}

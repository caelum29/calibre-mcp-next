// What a ranking is asked for and what it ranks: the request, the hits of each half, and the hits in order.
import type { MatterKind } from "../outline/matter-kind.js";
import type { Scored } from "./tie-order.js";

/** Which halves rank; the eval also asks for one half alone. */
export type RankingMode = "hybrid" | "vector" | "keyword";

/** What a hit stands for: the best Passage of each Book, a Passage of the one Book searched, or a Figure. */
export type RankingScope = "books" | "passages" | "figures";

/** The search a ranking belongs to. */
export interface RankingRequest {
  mode: RankingMode;
  scope: RankingScope;
  /** How many hits the agent asked for. */
  limit: number;
  /** Whether a reranker is there to be asked. */
  reranks: boolean;
}

/** A unit one half scored; an absent Matter kind means body text, as for every Figure. */
export interface ScoredChunk extends Scored {
  matter?: MatterKind;
}

/** A unit one half found, with the text the reranker scores. */
export interface Hit extends ScoredChunk {
  text: string;
}

/** What each half found, best first; in scope `books` one hit per Book (`bestPerBook`). */
export interface Halves<H> {
  vector: readonly H[];
  keyword: readonly H[];
}

/** A hit at its place, with the scores that count for confidence. */
export interface RankedHit<H> {
  hit: H;
  /** Of the vector half's hit, also when the rerank chose the Book's keyword Chunk. */
  cosine?: number;
  rerankScore?: number;
}

// How deep a ranking reads, and how much of it a rerank scores.
import type { RankingRequest } from "../hits.js";

const HALF_DEPTH = 50;

/** The most pairs one rerank scores: at 0.35 to 0.5 s a pair on a Mac's CPU, 10 to 15 s. */
export const RERANK_PAIRS = 30;

/** Keyword mode measures the keyword half alone, so nothing reorders it. */
export const canRerank = ({ mode, reranks }: RankingRequest): boolean => reranks && mode !== "keyword";

/** How many ranked items go forward: enough to fill the rerank, else what the agent asked for. */
export const forwardDepth = (request: RankingRequest): number =>
  canRerank(request) ? Math.max(request.limit, RERANK_PAIRS) : request.limit;

/** How many hits to ask each half for. */
export const halfDepth = (request: RankingRequest): number =>
  request.mode === "hybrid" ? HALF_DEPTH : forwardDepth(request);

/**
 * How many Chunks the keyword half reads, by `byBm25`, to find `books` Books: one long Book can hold many of
 * the best. The cut decides which Books are found at all, so a store takes it from here.
 */
export const keywordChunkDepth = (books: number): number => Math.max(books * 20, 200);

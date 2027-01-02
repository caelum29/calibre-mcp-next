// Use-case: the Passages that answer a question, in the order of the ranking rules (src/domain/ranking/). One Book is
// ranked by its Passages, several by the best Passage of each (ADR-0059).
import type { Result } from "../domain/kernel/result.js";
import type { MatterKind } from "../domain/outline/matter-kind.js";
import type { RankingMode } from "../domain/ranking/hits.js";
import type { Embedder } from "./ports/embedder.js";
import type { CandidateSearch } from "./ports/index-store.js";
import type { Stemmer } from "./ports/matching.js";
import type { Reranker } from "./ports/reranker.js";

export interface RankPassagesPorts {
  index: Pick<CandidateSearch, "findByVector" | "findByWords" | "languages">;
  embedder: Embedder;
  stemmer: Stemmer;
  /** Undefined only in the tiers of the eval that run without a rerank. */
  reranker?: Reranker | undefined;
}

export interface RankPassagesRequest {
  libraryId: string;
  question: string;
  /** The Selection: every Book of the Index, or these. */
  books: "library" | readonly number[];
  /** Most Passages to give. */
  limit: number;
  /** For the eval only, which also asks for one half alone; omitted = hybrid. */
  mode?: RankingMode | undefined;
}

/** A Passage that answers a question, with the Book it stands in. */
export interface FoundPassage {
  bookId: number;
  title: string;
  authors: string[];
  /** Of publication; null when Calibre has none. */
  year: number | null;
  /** Lower case. */
  format: string;
  /** Where the excerpt starts in the clean Book text. */
  offset: number;
  /** After a "…" when it starts inside its Chunk. */
  excerpt: string;
  matterKind: MatterKind;
}

/** A Passage at its place. */
export interface RankedPassage {
  passage: FoundPassage;
  /** What only the eval reads: no tool shows it (ADR-0057). */
  forEval: {
    /** The span of its Chunk in the text that holds the Figure markers. */
    marked: { start: number; end: number };
    cosine?: number;
    rerankScore?: number;
  };
}

/** The Passages, best first. */
export interface RankedPassages {
  passages: RankedPassage[];
  /** False when no rerank ran, so that the order is the rougher one of the two halves. */
  reranked: boolean;
  /** Whether the Passages are a weak match. */
  lowConfidence: boolean;
  /** The best cosine of the Passages, for the eval only; absent when no vector ran. */
  maxCosine?: number;
}

/** Ranks the Passages of the Selection by how well they answer the question. */
export function rankPassages(
  ports: RankPassagesPorts,
  request: RankPassagesRequest,
): Promise<Result<RankedPassages, never>> {
  return Promise.reject(new Error(`not implemented: ${request.question} over ${ports.embedder.description.model}`));
}

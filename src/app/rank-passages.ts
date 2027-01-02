// Use-case: the Passages that answer a question, in the order of the ranking rules (src/domain/ranking/). One Book is
// ranked by its Passages, several by the best Passage of each (ADR-0059).
import type { IndexError } from "../domain/index-file/index-error.js";
import { ok, type Result } from "../domain/kernel/result.js";
import type { ModelError } from "../domain/models/model-error.js";
import { BODY_KIND, type MatterKind } from "../domain/outline/matter-kind.js";
import { passageExcerpt } from "../domain/passages/excerpt-window.js";
import type { Halves, RankedHit, RankingMode, RankingRequest } from "../domain/ranking/hits.js";
import { finishRanking, halfDepth, startRanking } from "../domain/ranking/ranking.js";
import { stemQuery } from "../domain/ranking/stem-query.js";
import type { Embedder } from "./ports/embedder.js";
import type { CandidateSearch, FoundBook, FoundChunk, SearchScope } from "./ports/index-store.js";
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
  /** The Selection: every Book of the Index, or these, each id once. */
  books: "library" | readonly number[];
  /** Most Passages to give. */
  limit: number;
  /** For the eval only, which also asks for one half alone; omitted = hybrid. */
  mode?: RankingMode | undefined;
}

/** A Passage that answers a question, with the Book it stands in. */
export interface FoundPassage extends Pick<FoundBook, "title" | "authors" | "year" | "format"> {
  bookId: number;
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
export async function rankPassages(
  ports: RankPassagesPorts,
  request: RankPassagesRequest,
): Promise<Result<RankedPassages, IndexError | ModelError>> {
  const scope = scopeOf(request.books);
  const inOneBook = typeof scope === "object" && "bookId" in scope;
  const ranking: RankingRequest = {
    mode: request.mode ?? "hybrid",
    scope: inOneBook ? "passages" : "books",
    limit: request.limit,
    reranks: ports.reranker !== undefined,
  };
  const halves = await halvesOf(ports, request, { scope, ranking });
  if (!halves.ok) return halves;
  const open = startRanking(halves.value, ranking);
  const { hits, reranked, lowConfidence, maxCosine } = finishRanking(open, await scoresOf(ports, request, open.pairs));
  const shownBy = { question: request.question, inOneBook, stemmer: ports.stemmer };
  return ok({
    passages: hits.map((ranked) => rankedPassage(ranked, shownBy)),
    reranked,
    lowConfidence,
    ...(maxCosine === undefined ? null : { maxCosine }),
  });
}

/** What the store searches: a Selection of one Book is that Book's Chunks, not its best one. */
function scopeOf(books: RankPassagesRequest["books"]): SearchScope {
  if (books === "library") return books;
  const [bookId, ...others] = books;
  return bookId !== undefined && others.length === 0 ? { bookId } : { bookIds: books };
}

/** What each half finds; a half the mode leaves out finds nothing and costs nothing. */
async function halvesOf(
  ports: RankPassagesPorts,
  request: RankPassagesRequest,
  { scope, ranking }: { scope: SearchScope; ranking: RankingRequest },
): Promise<Result<Halves<FoundChunk>, IndexError | ModelError>> {
  const search = { scope, depth: halfDepth(ranking) };
  // the words first: an Index that cannot be used is found out before the model is loaded
  const keyword = ranking.mode === "vector" ? ok([]) : keywordHalf(ports, request, search);
  if (!keyword.ok) return keyword;
  if (ranking.mode === "keyword") return ok({ vector: [], keyword: keyword.value });
  const question = await ports.embedder.embedQuery(request.question);
  if (!question.ok) throw new Error("not implemented");
  const vector = ports.index.findByVector(request.libraryId, { ...search, vector: question.value });
  return vector.ok ? ok({ vector: vector.value, keyword: keyword.value }) : vector;
}

function keywordHalf(
  { index, stemmer }: RankPassagesPorts,
  { libraryId, question }: RankPassagesRequest,
  search: { scope: SearchScope; depth: number },
): Result<FoundChunk[], IndexError> {
  const languages = index.languages(libraryId);
  if (!languages.ok) return languages;
  return index.findByWords(libraryId, { ...search, query: stemQuery(question, stemmer, languages.value) });
}

/** The rerank's scores of `chunks`; undefined when none ran. A rerank that fails costs the order, not the answer. */
async function scoresOf(
  { reranker }: RankPassagesPorts,
  { question }: RankPassagesRequest,
  chunks: readonly FoundChunk[],
): Promise<number[] | undefined> {
  if (reranker === undefined || chunks.length === 0) return undefined;
  const scores = await reranker.rerank(
    question,
    chunks.map(({ text }) => text),
  );
  return scores.ok ? scores.value : undefined;
}

function rankedPassage(
  { hit, cosine, rerankScore }: RankedHit<FoundChunk>,
  shownBy: Parameters<typeof passageExcerpt>[1],
): RankedPassage {
  const { title, authors, year, format } = hit.book;
  return {
    passage: {
      bookId: hit.bookId,
      title,
      authors,
      year,
      format,
      ...passageExcerpt(hit, shownBy),
      matterKind: hit.matter ?? BODY_KIND,
    },
    forEval: {
      marked: hit.marked,
      ...(cosine === undefined ? null : { cosine }),
      ...(rerankScore === undefined ? null : { rerankScore }),
    },
  };
}

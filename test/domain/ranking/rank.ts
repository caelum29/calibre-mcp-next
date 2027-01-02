// Runs both steps of a ranking over plain lists, with a table of scores in place of the reranker, and
// records what the reranker was asked. Hits carry more than the rules read, as a store's hits do.
import type { Halves, Hit, RankingRequest } from "../../../src/domain/ranking/hits.js";
import { finishRanking, startRanking } from "../../../src/domain/ranking/ranking.js";
import type { MatterKind } from "../../../src/domain/outline/matter-kind.js";

/** A Chunk or Figure of a half; its span follows from its id, so that a test can tell two Chunks apart. */
export type TestHit = Hit & { body: string; charStart: number; charEnd: number };

type Place = { book: number; unit?: number };

/** A hit in Book `book`; `unit` is its own id, by default the Book's. */
export function hitOf(
  { book, unit = book }: Place,
  body: string,
  more: { score: number; matter?: MatterKind },
): TestHit {
  return { bookId: book, unitId: unit, text: body, body, charStart: unit * 100, charEnd: unit * 100 + 50, ...more };
}

type Scores = Record<string, number>;

/**
 * Rank `halves`. `rerank` maps a text to its score, and a text it lacks scores 0.1; "fails" gives the
 * ranking no scores. Without `rerank` no reranker is there at all.
 */
export function rank(
  halves: Partial<Halves<TestHit>>,
  request: Omit<RankingRequest, "reranks">,
  rerank?: Scores | "fails",
) {
  const open = startRanking({ vector: [], keyword: [], ...halves }, { ...request, reranks: rerank !== undefined });
  const texts = open.pairs.map(({ text }) => text);
  const scores = rerank === undefined || rerank === "fails" ? undefined : texts.map((text) => rerank[text] ?? 0.1);
  return { ...finishRanking(open, scores), calls: texts.length > 0 ? [texts] : [] };
}

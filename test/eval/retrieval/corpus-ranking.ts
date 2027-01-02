// The server's ranking over the retrieval corpus: each Book is cut and written into an Index in memory as a build does
// it, and each question goes to the ranking use-case.
import type { Embedder } from "../../../src/app/ports/embedder.js";
import type { Reranker } from "../../../src/app/ports/reranker.js";
import { rankPassages } from "../../../src/app/rank-passages.js";
import { indexedText, memoryIndexStore, stemmer } from "../../fakes/indexed-books.js";
import type { Ranking } from "./ranking.js";

const LIBRARY = "eval";
const TOP_K = 10;

/** A ranking by these models; without a reranker it keeps the fused order. */
export function corpusRanking({ embedder, reranker }: { embedder: Embedder; reranker?: Reranker }): Ranking {
  const index = memoryIndexStore(embedder.description);
  return {
    indexBook: async (book) => index.replaceBook(LIBRARY, await indexedText(book, embedder)),
    ask: async ({ query, mode, bookId, figures }) => {
      if (figures) throw new Error("Figures are not in the Index before #1002");
      const answer = await rankPassages(
        { index, embedder, stemmer, reranker },
        { libraryId: LIBRARY, question: query, books: bookId === undefined ? "library" : [bookId], limit: TOP_K, mode },
      );
      if (!answer.ok) throw new Error(`the ranking failed on "${query}"`);
      const { passages, reranked, lowConfidence, maxCosine } = answer.value;
      return {
        hits: passages.map(({ passage, forEval }) =>
          bookId === undefined ? { bookId: passage.bookId } : forEval.marked,
        ),
        reranked,
        lowConfidence,
        ...(maxCosine === undefined ? null : { maxCosine }),
      };
    },
  };
}

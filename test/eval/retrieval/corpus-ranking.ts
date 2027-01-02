// The server's ranking over the retrieval corpus: each Book is cut and written into an Index in memory as a build does
// it, and each question goes to the ranking use-case.
import type { Embedder } from "../../../src/app/ports/embedder.js";
import type { IndexedBook } from "../../../src/app/ports/index-store.js";
import type { Reranker } from "../../../src/app/ports/reranker.js";
import { rankPassages } from "../../../src/app/rank-passages.js";
import { bookChunks, embeddedText } from "../../../src/domain/index-text/chunks.js";
import { detectBookLanguage } from "../../../src/domain/language/detect.js";
import { bookPlaces } from "../../../src/domain/outline/place.js";
import { indexedBook, memoryIndexStore, stemmer } from "../../fakes/indexed-books.js";
import type { CorpusBook, Ranking } from "./ranking.js";

const LIBRARY = "eval";
const TOP_K = 10;
// the corpus has no caption lines, so its Figures are placed by page, which only a PDF's text allows
const CONVERTER = "pdftotext";

async function toIndex(book: CorpusBook, embedder: Embedder): Promise<IndexedBook> {
  const { text } = book;
  const language = detectBookLanguage(text);
  const places = bookPlaces({ format: "txt", text, outlineSources: {} });
  const chunks = await bookChunks(
    { ...book, language, converter: CONVERTER },
    { countTokens: (slice) => embedder.countTokens(slice), places },
  );
  const vectors = await embedder.embedPassages(chunks.map((chunk) => embeddedText(book, chunk.text)));
  const { bookId, title, authors } = book;
  const made = indexedBook({
    bookId,
    title,
    authors,
    language,
    places,
    format: "txt",
    chunks: chunks.map((chunk) => chunk.text),
  });
  return {
    ...made,
    chunks: made.chunks.map((chunk, i) => {
      const vector = vectors[i];
      if (vector === undefined) throw new Error(`Book ${bookId}: Chunk ${i} got no vector`);
      return { ...chunk, ...chunks[i], vector };
    }),
  };
}

/** A ranking by these models; without a reranker it keeps the fused order. */
export function corpusRanking({ embedder, reranker }: { embedder: Embedder; reranker?: Reranker }): Ranking {
  const index = memoryIndexStore();
  return {
    indexBook: async (book) => index.replaceBook(LIBRARY, await toIndex(book, embedder)),
    ask: async ({ query, mode, bookId, figures }) => {
      if (figures) throw new Error("Figures are not in the Index before #1002");
      const { passages, reranked, lowConfidence, maxCosine } = await rankPassages(
        { index, embedder, stemmer, reranker },
        { libraryId: LIBRARY, question: query, books: bookId === undefined ? "library" : [bookId], limit: TOP_K, mode },
      );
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

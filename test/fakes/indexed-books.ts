// Books as the Index store takes them, made from their texts: stemmed by the real stemmer and, unless a test gives a
// vector, embedded by the hash embedder. Also a store that keeps its Indexes in memory.
import { openIndex } from "../../src/adapters/index-store/open-index.js";
import { createSqliteIndexStore, type SqliteIndexStore } from "../../src/adapters/index-store/sqlite-index-store.js";
import { createSnowballStemmer } from "../../src/adapters/matching/snowball-stemmer.js";
import type { Embedder } from "../../src/app/ports/embedder.js";
import type { IndexedBook, IndexedVersions } from "../../src/app/ports/index-store.js";
import { bookStems } from "../../src/domain/index-text/book-stems.js";
import { bookChunks, embeddedText, type BookToCut } from "../../src/domain/index-text/chunks.js";
import { detectBookLanguage } from "../../src/domain/language/detect.js";
import type { MatterKind } from "../../src/domain/outline/matter-kind.js";
import { bookPlaces } from "../../src/domain/outline/place.js";
import type { StemmedQuery } from "../../src/domain/ranking/keyword-match.js";
import { stemQuery } from "../../src/domain/ranking/stem-query.js";
import { hashEmbedder, hashVector } from "./hash-embedder.js";

export const stemmer = createSnowballStemmer();

/** A Chunk by its text; the span follows from the Chunks before it. */
export interface ChunkText {
  text: string;
  vector?: Float32Array;
  matterKind?: MatterKind;
}

/** What a test says of a Book; the rest is made up. */
export type BookInput = Partial<Omit<IndexedBook, "chunks" | "versions">> & {
  bookId: number;
  chunks: readonly (string | ChunkText)[];
  versions?: Partial<IndexedVersions>;
};

const VERSIONS: IndexedVersions = {
  textRules: 1,
  outlineRules: 1,
  figureRules: 1,
  chunkRules: 1,
  stems: "en:1|ru:1|uk:1",
  modelLibrary: "hash",
};

export function indexedBook({ bookId, chunks, versions, ...given }: BookInput): IndexedBook {
  const { title = `Book ${bookId}`, authors = ["Ann Author"], language } = given;
  const metadataText = given.metadata?.text ?? `${title}\n${authors.join(", ")}`;
  const texts = chunks.map((chunk) => (typeof chunk === "string" ? { text: chunk } : chunk));
  const stems = bookStems({ title, authors, language, metadataText, chunks: texts.map(({ text }) => text) }, stemmer);
  let at = 0;
  return {
    bookId,
    title,
    authors,
    year: 2001,
    language,
    format: "epub",
    madeFrom: { kind: "format_stamp", size: 1000, mtime: "2026-01-01T00:00:00+00:00" },
    textFingerprint: `fingerprint of ${bookId}`,
    places: { sections: [], frontMatterEnd: 0, pageStarts: null },
    nameStems: stems.name,
    metadata: {
      text: metadataText,
      blurbChars: 0,
      stems: stems.metadata,
      vector: hashVector(metadataText),
      lastModified: "2026-01-02T00:00:00+00:00",
    },
    ...given,
    versions: { ...VERSIONS, ...versions },
    chunks: texts.map(({ text, vector = hashVector(text), matterKind = "body" }, i) => {
      const start = at;
      at += text.length;
      const span = { start, end: at };
      return {
        text,
        cleanText: text,
        charStart: start,
        charEnd: at,
        marked: span,
        matterKind,
        stems: stems.chunks[i] ?? "",
        vector,
      };
    }),
  };
}

/** A Book of which a test has the text. */
export type TextInput = Omit<BookToCut, "language" | "converter"> & { bookId: number };

/**
 * A Book cut, embedded and placed as a build does it from a TXT. Its Figures are placed as in a PDF, by their caption
 * lines or at the start of their page.
 */
export async function indexedText(book: TextInput, embedder: Embedder = hashEmbedder): Promise<IndexedBook> {
  const { bookId, title, authors, text } = book;
  const language = detectBookLanguage(text);
  const places = bookPlaces({ format: "txt", text, outlineSources: {} });
  const chunks = await bookChunks(
    { ...book, language, converter: "pdftotext" },
    { countTokens: (slice) => embedder.countTokens(slice), places },
  );
  const vectors = await embedder.embedPassages(chunks.map((chunk) => embeddedText(book, chunk.text)));
  const texts = chunks.map((chunk) => chunk.text);
  const made = indexedBook({ bookId, title, authors, language, places, format: "txt", chunks: texts });
  return {
    ...made,
    chunks: made.chunks.map((chunk, i) => {
      const vector = vectors[i];
      if (vector === undefined) throw new Error(`Book ${bookId}: Chunk ${i} got no vector`);
      return { ...chunk, ...chunks[i], vector };
    }),
  };
}

/** A store whose Indexes live as long as it does. */
export function memoryIndexStore(): SqliteIndexStore {
  return createSqliteIndexStore((libraryId) =>
    openIndex(":memory:", { libraryId, embedder: hashEmbedder.description }),
  );
}

/** A query stemmed for the Books that `store` holds. */
export const queryFor = (store: SqliteIndexStore, libraryId: string, text: string): StemmedQuery =>
  stemQuery(text, stemmer, store.languages(libraryId));

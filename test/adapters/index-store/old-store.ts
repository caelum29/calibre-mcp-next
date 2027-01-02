// The Index store under the method names of the Old server's store, so that its tests keep their assertions word for word.
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { onTestFinished } from "vitest";
import { openIndex } from "../../../src/adapters/index-store/open-index.js";
import { createSqliteIndexStore } from "../../../src/adapters/index-store/sqlite-index-store.js";
import { createSystemClock } from "../../../src/adapters/runtime/system-clock.js";
import { decodeVector } from "../../../src/adapters/index-store/vector-blob.js";
import type { FoundChunk } from "../../../src/app/ports/index-store.js";
import type { LanguageId } from "../../../src/domain/language/language-pack.js";
import type { MatterKind } from "../../../src/domain/outline/matter-kind.js";
import { l2normalize } from "../../../src/domain/ranking/vector.js";
import { hashEmbedder, hashVector } from "../../fakes/hash-embedder.js";
import { connectionFiles, indexedBook, queryFor, valueOf, withWrites } from "../../fakes/indexed-books.js";

export const LIB = "Test_Lib";
export const EMBED_DIM = hashEmbedder.description.dimension;

export interface OldChunk {
  body: string;
  charStart: number;
  charEnd: number;
  vector?: Float32Array;
  matterKind?: MatterKind;
}

export interface OldBook {
  bookId: number;
  title: string;
  authors: string[];
  lang?: LanguageId;
}

/** A unit vector on one axis, so orthogonal to any other. */
export function axis(i: number): Float32Array {
  const v = new Float32Array(EMBED_DIM);
  v[i] = 1;
  return l2normalize(v);
}

/** A unit vector on axis 0 tilted by `w` towards the last one: a query on axis 0 ranks a larger `w` higher. */
export function tilt(w: number): Float32Array {
  const v = new Float32Array(EMBED_DIM);
  v[0] = w;
  v[EMBED_DIM - 1] = 1 - w;
  return l2normalize(v);
}

const oldHit = ({ unitId, text, matter, book, bookId, score, charStart, charEnd }: FoundChunk) => ({
  chunkId: unitId,
  body: text,
  ...(matter && { matterKind: matter }),
  title: book.title,
  bookId,
  score,
  charStart,
  charEnd,
});

// The searches take their arguments as one list, as more than three parameters are an error here and the old calls have
// four.
type InSome<Q> = [lib: string, query: Q, k: number, allow?: ReadonlySet<number>];
type InOne<Q> = [lib: string, bookId: number, query: Q, k: number];

const some = (allow?: ReadonlySet<number>) => (allow ? { bookIds: [...allow] } : "library");

/** The Old server's store over the new one, on the Index that `connect` opens. */
export function oldStoreOver(
  connect: (libraryId: string) => DatabaseSync,
  parts: { decode?: typeof decodeVector } = {},
) {
  const files = connectionFiles(connect);
  const store = withWrites(createSqliteIndexStore({ files, clock: createSystemClock(), ...parts }));
  const query = (lib: string, text: string) => queryFor(store, lib, text);
  return {
    replaceBook: (lib: string, { lang, ...meta }: OldBook, chunks: readonly OldChunk[]) => {
      const book = indexedBook({
        ...meta,
        language: lang,
        chunks: chunks.map(({ body, vector = hashVector(body), matterKind }) => ({
          text: body,
          vector,
          ...(matterKind && { matterKind }),
        })),
      });
      const spans = chunks.map(({ charStart, charEnd }) => ({ charStart, charEnd }));
      store.replaceBook(lib, { ...book, chunks: book.chunks.map((chunk, i) => ({ ...chunk, ...spans[i] })) });
    },
    deleteBooks: (lib: string, bookIds: number[]) => store.removeBooks(lib, bookIds),
    searchLibrary: (...[lib, vector, k, allow]: InSome<Float32Array>) =>
      valueOf(store.findByVector(lib, { scope: some(allow), vector, depth: k })).map(oldHit),
    searchBook: (...[lib, bookId, vector, k]: InOne<Float32Array>) =>
      valueOf(store.findByVector(lib, { scope: { bookId }, vector, depth: k })).map(oldHit),
    searchLibraryFts: (...[lib, text, k, allow]: InSome<string>) =>
      valueOf(store.findByWords(lib, { scope: some(allow), query: query(lib, text), depth: k })).map(oldHit),
    searchBookFts: (...[lib, bookId, text, k]: InOne<string>) =>
      valueOf(store.findByWords(lib, { scope: { bookId }, query: query(lib, text), depth: k })).map(oldHit),
    close: () => store.close(),
  };
}

export type OldStore = ReturnType<typeof oldStoreOver>;

/** The Index of `LIB` in `file`. */
export const openAt = (file: string, busyTimeoutMs = 5000) =>
  openIndex(file, { libraryId: LIB, embedder: hashEmbedder.description, busyTimeoutMs });

/** A store in memory, closed when the test ends. */
export function memoryStore(): OldStore {
  const store = oldStoreOver(() => openAt(":memory:"));
  onTestFinished(() => store.close());
  return store;
}

/** One Index file that stores and raw connections share, as the processes of two clients do. */
export function indexFile() {
  const dir = mkdtempSync(join(tmpdir(), "calibre-mcp-index-"));
  const file = join(dir, "index.sqlite");
  const opened: { close(): void }[] = [];
  const closedLater = <T extends { close(): void }>(connection: T): T => {
    opened.push(connection);
    return connection;
  };
  let decodes = 0;
  const decode: typeof decodeVector = (blob, dimension) => {
    decodes++;
    return decodeVector(blob, dimension);
  };
  return {
    file,
    decode,
    store: (busyTimeoutMs?: number): OldStore =>
      closedLater(oldStoreOver(() => openAt(file, busyTimeoutMs), { decode })),
    raw: (options: { readOnly?: boolean } = {}): DatabaseSync => {
      const db = new DatabaseSync(file, options);
      opened.push({ close: () => db.isOpen && db.close() });
      return db;
    },
    /** How many vectors `search` decoded, by any store that was given `decode`. */
    decoded: (search: () => object): number => {
      const before = decodes;
      search();
      return decodes - before;
    },
    remove: () => {
      for (const connection of opened.splice(0)) connection.close();
      rmSync(dir, { recursive: true, force: true });
    },
  };
}

export type IndexFile = ReturnType<typeof indexFile>;

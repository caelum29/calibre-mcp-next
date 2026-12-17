// The Book files part of FakeContentServer: cover thumbnails, Data files and Format files, whole or a byte range
// of one (ADR-0046, #712).
import type { BookCover } from "../../../src/domain/book/book.js";
import type { DataFile } from "../../../src/domain/book/book-files.js";
import type { ByteRange, FormatFile, FormatRange, RangePastEnd } from "../../../src/domain/book/format-range.js";
import type { ContentServerError } from "../../../src/domain/content-server/content-server-error.js";
import { err, ok, type Result } from "../../../src/domain/kernel/result.js";
import { BookRecordsPart } from "./book-records.js";
import type { LibraryOptions } from "./library.js";
import { mapOf } from "./state.js";

/** Key of {@link BookFilesOptions.files}: Library ID, book id and upper-case Format. */
export const formatFileKey = (libraryId: string, id: number, format: string): string =>
  `${libraryId}/${id}/${format.toUpperCase()}`;

/** Key of {@link BookFilesOptions.covers}: Library ID and book id. */
export const coverKey = (libraryId: string, id: number): string => `${libraryId}/${id}`;

/** The options of the Book files part. */
export interface BookFilesOptions extends LibraryOptions {
  /**
   * File bytes per {@link formatFileKey}. A Format a Book lists but that is not named here is the
   * UTF-8 of "<FORMAT> of book <id>"; a Format the Book does not list is Calibre's 404.
   */
  files?: Record<string, Uint8Array>;
  /** Cover thumbnails per {@link coverKey}; a Book not named here has no cover. */
  covers?: Record<string, BookCover>;
  /** Data files per Library ID then book id (#183); a Book not named here has none. */
  dataFiles?: Record<string, Record<number, DataFile[]>>;
}

/** `coverThumbnail`, `dataFiles` and `formatFile`. */
export class BookFilesPart extends BookRecordsPart {
  readonly #files: Map<string, Uint8Array>;
  readonly #covers: Map<string, BookCover>;
  readonly #dataFiles: Map<string, Record<number, DataFile[]>>;
  #coverFailure: ContentServerError | undefined;
  #dataFilesFailure: ContentServerError | undefined;
  #downloadFailure: ContentServerError | undefined;
  /** Every `coverThumbnail` call, as its {@link coverKey}, in order. */
  readonly coverCalls: string[] = [];
  /** Every `dataFiles` call, as its {@link coverKey}, in order. */
  readonly dataFileCalls: string[] = [];
  /** Every `formatFile` call, as its {@link formatFileKey}, in order. */
  readonly downloads: string[] = [];

  constructor(options: BookFilesOptions = {}) {
    super(options);
    this.#files = new Map(Object.entries(options.files ?? {}));
    this.#covers = new Map(Object.entries(options.covers ?? {}));
    this.#dataFiles = mapOf(options.dataFiles);
  }

  /** Make only `coverThumbnail` fail, as a slow cover does. */
  failCoverWith(error: ContentServerError): void {
    this.#coverFailure = error;
  }

  /** Make only `dataFiles` fail, as a Calibre that refuses the request does. */
  failDataFilesWith(error: ContentServerError): void {
    this.#dataFilesFailure = error;
  }

  /** Make only `formatFile` fail, as a download that times out does. */
  failDownloadWith(error: ContentServerError): void {
    this.#downloadFailure = error;
  }

  override recover(): void {
    super.recover();
    this.#downloadFailure = undefined;
    this.#dataFilesFailure = undefined;
    this.#coverFailure = undefined;
  }

  coverThumbnail(libraryId: string, id: number): Promise<Result<BookCover | undefined, ContentServerError>> {
    const failure = this.failure ?? this.#coverFailure;
    if (failure) return Promise.resolve(err(failure));
    this.coverCalls.push(coverKey(libraryId, id));
    return Promise.resolve(ok(this.#covers.get(coverKey(libraryId, id))));
  }

  dataFiles(libraryId: string, id: number): Promise<Result<DataFile[], ContentServerError>> {
    this.dataFileCalls.push(coverKey(libraryId, id));
    const failure = this.failure ?? this.#dataFilesFailure;
    if (failure) return Promise.resolve(err(failure));
    const held = this.books.get(libraryId)?.some((book) => book.id === id);
    if (!this.serves(libraryId) || !held) return Promise.resolve(this.notFound());
    return Promise.resolve(ok(structuredClone(this.#dataFiles.get(libraryId)?.[id] ?? [])));
  }

  formatFile(libraryId: string, id: number, format: string) {
    const key = formatFileKey(libraryId, id, format);
    this.downloads.push(key);
    const failure = this.failure ?? this.#downloadFailure;
    if (failure) return Promise.resolve(err(failure));
    const book = this.books.get(libraryId)?.find((b) => b.id === id);
    if (!this.serves(libraryId) || !book?.formats.includes(format.toUpperCase())) {
      return Promise.resolve(this.notFound());
    }
    const bytes = this.#files.get(key) ?? new TextEncoder().encode(`${format.toUpperCase()} of book ${id}`);
    return Promise.resolve(ok(bytes.slice()));
  }

  formatRange(_file: FormatFile, _range: ByteRange): Promise<Result<FormatRange, ContentServerError | RangePastEnd>> {
    throw new Error(`not implemented: formatRange over ${this.#files.size} files`);
  }
}

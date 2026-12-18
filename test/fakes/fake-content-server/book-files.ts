// The Book files part of FakeContentServer: cover thumbnails, Data files and Format files, whole or a byte range
// of one (ADR-0046, #712).
import { createHash } from "node:crypto";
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

  dataFile(libraryId: string, id: number, name: string): Promise<Result<Uint8Array, ContentServerError>> {
    throw new Error(`not implemented: dataFile ${name} of Book ${id} in ${libraryId} at ${this.url}`);
  }

  formatFile(libraryId: string, id: number, format: string) {
    this.downloads.push(formatFileKey(libraryId, id, format));
    const failure = this.failure ?? this.#downloadFailure;
    if (failure) return Promise.resolve(err(failure));
    const file = this.#storedFile({ libraryId, bookId: id, format });
    return Promise.resolve(file.ok ? ok(file.value.slice()) : file);
  }

  /**
   * A range of the stored file, as Calibre 9.20 answers a Range request (#712): cut at the end of the
   * file, refused from the end on; the version is the file's sha-1, quoted as an ETag, so it changes
   * when the file does.
   */
  formatRange(file: FormatFile, range: ByteRange): Promise<Result<FormatRange, ContentServerError | RangePastEnd>> {
    if (this.failure) return Promise.resolve(err(this.failure));
    const stored = this.#storedFile(file);
    return Promise.resolve(stored.ok ? rangeOf(stored.value, range) : stored);
  }

  /** The bytes of a Format the Book lists, or Calibre's 404. */
  #storedFile({ libraryId, bookId, format }: FormatFile): Result<Uint8Array, ContentServerError> {
    const book = this.books.get(libraryId)?.find((b) => b.id === bookId);
    if (!this.serves(libraryId) || !book?.formats.includes(format.toUpperCase())) return this.notFound();
    const key = formatFileKey(libraryId, bookId, format);
    return ok(this.#files.get(key) ?? new TextEncoder().encode(`${format.toUpperCase()} of book ${bookId}`));
  }
}

/** `length` bytes of `bytes` from `start`, cut at the end; Calibre's 416 from the end on. */
function rangeOf(bytes: Uint8Array, { start, length }: ByteRange): Result<FormatRange, RangePastEnd> {
  const totalSize = bytes.length;
  if (start >= totalSize) return err({ code: "invalid_position", totalSize });
  const version = `"${createHash("sha1").update(bytes).digest("hex")}"`;
  return ok({ bytes: bytes.slice(start, start + length), totalSize, version });
}

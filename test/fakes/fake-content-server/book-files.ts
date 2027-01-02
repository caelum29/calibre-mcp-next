// The Book files part of FakeContentServer: cover thumbnails, Data files and their bytes, and Format files, whole
// or a byte range of one (ADR-0046, #712). It keeps what a merge's file steps write (#489) for the Writes part.
import { createHash } from "node:crypto";
import type { BookCover } from "../../../src/domain/book/book.js";
import type { AddDataFileCall, AddFormatCall, DownloadLimits } from "../../../src/app/ports/content-server.js";
import { conversionAborted, type ConversionAborted } from "../../../src/domain/book-text/extraction-error.js";
import type { CoverSize, DataFile, FormatSize } from "../../../src/domain/book/book-files.js";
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

/** Key of {@link BookFilesOptions.dataFileBytes}: Library ID, book id and the name in the data folder. */
export const dataFileKey = (libraryId: string, id: number, name: string): string => `${libraryId}/${id}/${name}`;

/** The searches of one Book's cover, as get-book asks (`id:9 and cover:false`). */
const COVER_SEARCH = /^id:(\d+) and cover:(true|false)$/;

/** The `mtime` of every Format file the options do not stamp: a Book's `formatSizes` does (#915). */
const FILE_MTIME = "2026-01-01T00:00:00.000001+00:00";

/** A stand-in for the image Calibre generates for a Book without a cover (#177). */
const GENERATED_COVER: BookCover = { bytes: new Uint8Array([0xff, 0xd8, 0xff, 0xdb]), mimeType: "image/jpeg" };

/** The options of the Book files part. */
export interface BookFilesOptions extends LibraryOptions {
  /**
   * File bytes per {@link formatFileKey}. A Format a Book lists but that is not named here is the
   * UTF-8 of "<FORMAT> of book <id>"; a Format the Book does not list is Calibre's 404, as a file gone is (#960).
   */
  files?: Record<string, Uint8Array>;
  /** {@link formatFileKey}s of Formats a Book lists whose file is gone from the disk (#960). */
  missingFiles?: readonly string[];
  /** Covers per {@link coverKey}, given as the thumbnail too; a Book not named here has no cover. */
  covers?: Record<string, BookCover>;
  /** Data files per Library ID then book id (#183); a Book not named here has none. */
  dataFiles?: Record<string, Record<number, DataFile[]>>;
  /** Data file bytes per {@link dataFileKey} (#489); a listed file not named here is `size` zero bytes. */
  dataFileBytes?: Record<string, Uint8Array>;
}

/** `coverThumbnail`, `cover`, `dataFiles` and `formatFile`. */
export class BookFilesPart extends BookRecordsPart {
  readonly #files: Map<string, Uint8Array>;
  readonly #missingFiles: ReadonlySet<string>;
  /** The `mtime` of each file a write stored, per {@link formatFileKey}. */
  readonly #writtenAt = new Map<string, string>();
  readonly #covers: Map<string, BookCover>;
  readonly #dataFiles: Map<string, Record<number, DataFile[]>>;
  readonly #dataFileBytes: Map<string, Uint8Array>;
  /** The {@link coverKey}s of the Books a write gave a cover: their cover searches are answered from it. */
  readonly #coversWritten = new Set<string>();
  #coverFailure: ContentServerError | undefined;
  #dataFilesFailure: ContentServerError | undefined;
  #downloadFailure: ContentServerError | undefined;
  /** Every `coverThumbnail` call, as its {@link coverKey}, in order. */
  readonly coverCalls: string[] = [];
  /** The size of every `coverThumbnail` call, in order. */
  readonly coverSizes: CoverSize[] = [];
  /** Every `dataFiles` call, as its {@link coverKey}, in order. */
  readonly dataFileCalls: string[] = [];
  /** Every `formatFile` call, as its {@link formatFileKey}, in order. */
  readonly downloads: string[] = [];
  /** The limits of every `formatFile` call, in order. */
  readonly downloadLimits: DownloadLimits[] = [];

  constructor(options: BookFilesOptions = {}) {
    super(options);
    this.#files = new Map(Object.entries(options.files ?? {}));
    this.#missingFiles = new Set(options.missingFiles);
    this.#covers = new Map(Object.entries(options.covers ?? {}));
    this.#dataFiles = mapOf(options.dataFiles);
    this.#dataFileBytes = mapOf(options.dataFileBytes);
  }

  /** Make only `coverThumbnail` and `cover` fail, as a slow cover does. */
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

  /** The summaries with each Format's file size and `mtime`, as `/ajax/books` gives them in `format_metadata` (#491). */
  override async bookSummaries(libraryId: string, ids: readonly number[]) {
    const found = await super.bookSummaries(libraryId, ids);
    if (!found.ok) return found;
    return ok(found.value.map((book) => ({ ...book, formatSizes: this.formatSizes(libraryId, book.id) })));
  }

  /** One Book with the same sizes and `mtime`s as its summary (#915). */
  override async book(libraryId: string, id: number) {
    const found = await super.book(libraryId, id);
    if (!found.ok || !found.value) return found;
    return ok({ ...found.value, formatSizes: this.formatSizes(libraryId, id) });
  }

  coverThumbnail(
    libraryId: string,
    id: number,
    size: CoverSize = "thumbnail",
  ): Promise<Result<BookCover | undefined, ContentServerError>> {
    const failure = this.failure ?? this.#coverFailure;
    if (failure) return Promise.resolve(err(failure));
    this.coverCalls.push(coverKey(libraryId, id));
    this.coverSizes.push(size);
    return Promise.resolve(ok(this.#covers.get(coverKey(libraryId, id))));
  }

  cover(libraryId: string, id: number): Promise<Result<BookCover, ContentServerError>> {
    const failure = this.failure ?? this.#coverFailure;
    if (failure) return Promise.resolve(err(failure));
    const held = this.books.get(libraryId)?.some((book) => book.id === id);
    if (!this.serves(libraryId) || !held) return Promise.resolve(this.notFound());
    return Promise.resolve(ok(structuredClone(this.#covers.get(coverKey(libraryId, id)) ?? GENERATED_COVER)));
  }

  dataFiles(libraryId: string, id: number): Promise<Result<DataFile[], ContentServerError>> {
    this.dataFileCalls.push(coverKey(libraryId, id));
    const failure = this.failure ?? this.#dataFilesFailure;
    if (failure) return Promise.resolve(err(failure));
    const held = this.books.get(libraryId)?.some((book) => book.id === id);
    if (!this.serves(libraryId) || !held) return Promise.resolve(this.notFound());
    return Promise.resolve(ok(structuredClone(this.#dataFiles.get(libraryId)?.[id] ?? [])));
  }

  /** The bytes of a listed Data file, or Calibre's 404. */
  dataFile(libraryId: string, id: number, name: string): Promise<Result<Uint8Array, ContentServerError>> {
    if (this.failure) return Promise.resolve(err(this.failure));
    const file = this.#heldDataFiles(libraryId, id)?.find((f) => f.name === name);
    if (!file) return Promise.resolve(this.notFound());
    const bytes = this.#dataFileBytes.get(dataFileKey(libraryId, id, name)) ?? new Uint8Array(file.size);
    return Promise.resolve(ok(bytes.slice()));
  }

  /** A cancelled call gives no file, and one cancelled before it starts downloads none; no limit runs out here. */
  async formatFile(
    file: FormatFile,
    limits: DownloadLimits,
  ): Promise<Result<Uint8Array, ContentServerError | ConversionAborted>> {
    this.downloadLimits.push(limits);
    const cancelled = () => limits.signal?.aborted === true;
    if (cancelled()) return err(conversionAborted(file.format));
    this.downloads.push(formatFileKey(file.libraryId, file.bookId, file.format));
    // a turn of the event loop, so that a test can cancel a download on its way
    await Promise.resolve();
    if (cancelled()) return err(conversionAborted(file.format));
    const failure = this.failure ?? this.#downloadFailure;
    if (failure) return err(failure);
    const stored = this.#storedFile(file);
    return stored.ok ? ok(stored.value.slice()) : stored;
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

  /** A cover search of a Book a write gave a cover is answered from it; any other search as before. */
  protected override matched(libraryId: string, query: string): number[] {
    const [, id = "", wanted] = COVER_SEARCH.exec(query) ?? [];
    if (!this.#coversWritten.has(coverKey(libraryId, Number(id)))) return super.matched(libraryId, query);
    return wanted === "true" ? [Number(id)] : [];
  }

  /** Store a Book's new cover, as set-fields' `cover` does (#489). */
  protected storeCover(libraryId: string, id: number, cover: BookCover): void {
    this.#covers.set(coverKey(libraryId, id), { bytes: cover.bytes.slice(), mimeType: cover.mimeType });
    this.#coversWritten.add(coverKey(libraryId, id));
  }

  /** Store a Format's bytes, replacing the file of a Format the Book has (#489). */
  protected storeFormat({ libraryId, bookId, format, bytes }: AddFormatCall): void {
    const key = formatFileKey(libraryId, bookId, format);
    this.#files.set(key, bytes.slice());
    // also for identical bytes: Calibre writes the file again (#915)
    this.#writtenAt.set(key, new Date(this.clock()).toISOString().replace("Z", "+00:00"));
  }

  /**
   * Each Format a Book lists, with the size and `mtime` of its file: those the Book was given, else the size of
   * the bytes the fake serves. A metadata edit moves neither; a stored file moves both.
   */
  protected formatSizes(libraryId: string, bookId: number): FormatSize[] {
    const book = this.books.get(libraryId)?.find(({ id }) => id === bookId);
    return (book?.formats ?? []).flatMap((format) => {
      const writtenAt = this.#writtenAt.get(formatFileKey(libraryId, bookId, format));
      const given = book?.formatSizes;
      if (given && writtenAt === undefined) return structuredClone(given.filter((file) => file.format === format));
      const file = this.#storedFile({ libraryId, bookId, format });
      return [{ format, size: file.ok ? file.value.length : 0, mtime: writtenAt ?? FILE_MTIME }];
    });
  }

  /** Store a Data file, overwriting one of the same name, as `/data-files/upload` does (#489); the list after. */
  protected storeDataFile({ libraryId, bookId, name, bytes }: AddDataFileCall): DataFile[] {
    const library = this.#dataFiles.get(libraryId) ?? {};
    const others = (library[bookId] ?? []).filter((file) => file.name !== name);
    library[bookId] = [...others, { name, size: bytes.length }];
    this.#dataFiles.set(libraryId, library);
    this.#dataFileBytes.set(dataFileKey(libraryId, bookId, name), bytes.slice());
    return structuredClone(library[bookId]);
  }

  /** The Data files of a Book the Library holds; undefined for a Library or Book it does not. */
  #heldDataFiles(libraryId: string, id: number): DataFile[] | undefined {
    const held = this.books.get(libraryId)?.some((book) => book.id === id);
    if (!this.serves(libraryId) || !held) return undefined;
    return this.#dataFiles.get(libraryId)?.[id] ?? [];
  }

  /** The bytes of a Format the Book lists, or what Calibre's 404 for a Format file means. */
  #storedFile({ libraryId, bookId, format }: FormatFile): Result<Uint8Array, ContentServerError> {
    const book = this.books.get(libraryId)?.find((b) => b.id === bookId);
    if (!this.serves(libraryId) || !book) return this.notFound();
    const key = formatFileKey(libraryId, bookId, format);
    if (!book.formats.includes(format.toUpperCase()) || this.#missingFiles.has(key)) {
      return err({ code: "format_file_missing", retryable: false, url: "http://localhost:8080", bookId, format });
    }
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

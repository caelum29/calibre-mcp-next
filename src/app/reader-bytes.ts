// Use-case: one chunk of the file a Reader's Handle names, for the Reader's view (ADR-0051, #713). Each
// chunk is one Range request through the Content Server; a chunk of a file whose version moved on since
// calibre_show_book is refused, so the view never mixes two versions. Nothing is kept between calls.
import type { RangePastEnd } from "../domain/book/format-range.js";
import type { ContentServerError } from "../domain/content-server/content-server-error.js";
import { err, ok, type Result } from "../domain/kernel/result.js";
import { readReaderHandle } from "../domain/widget/reader-handle.js";
import type { ReaderChunk, ReaderFileChanged } from "../domain/widget/reader-text.js";
import type { InvalidHandle } from "../domain/widget/widget-handle.js";
import type { ContentServer } from "./ports/content-server.js";
import type { Signer } from "./ports/runtime.js";

export interface ReaderBytesPorts {
  server: Pick<ContentServer, "formatRange">;
  signer: Signer;
}

export interface ReaderBytesRequest {
  handle: string;
  /** The first byte, from 0. */
  start: number;
  /** How many bytes, at least 1; the tool caps it. */
  length: number;
}

/** A failure on the file a valid Handle names: the Library and the Book it names, for the Server log. */
export type InReaderFile<E> = E & { libraryId: string; bookId: number };

export type ReaderBytesError = InvalidHandle | InReaderFile<ContentServerError | RangePastEnd | ReaderFileChanged>;

export async function readerBytes(
  ports: ReaderBytesPorts,
  request: ReaderBytesRequest,
): Promise<Result<ReaderChunk, ReaderBytesError>> {
  const handle = readReaderHandle(ports.signer, request.handle);
  if (!handle.ok) return handle;
  const { version, ...file } = handle.value;
  const { start, length } = request;
  const range = await ports.server.formatRange(file, { start, length });
  if (!range.ok) return err({ ...range.error, libraryId: file.libraryId, bookId: file.bookId });
  if (range.value.version !== version) {
    return err({ code: "invalid_handle", reason: "file_changed", libraryId: file.libraryId, bookId: file.bookId });
  }
  return ok({ ...file, start, bytes: range.value.bytes, totalSize: range.value.totalSize });
}

/** readerBytes bound to its ports: what the tool injects (ADR-0021). */
export type ReaderBytes = (request: ReaderBytesRequest) => Promise<Result<ReaderChunk, ReaderBytesError>>;

/** Binds readerBytes to its ports; the Slice module calls it through provideOverPorts. */
export const createReaderBytes =
  (ports: ReaderBytesPorts): ReaderBytes =>
  (request) =>
    readerBytes(ports, request);

/** DI token for {@link ReaderBytes}. */
export const READER_BYTES = Symbol("ReaderBytes");

// Use-case: open a Book's PDF in the Reader at a page (ADR-0051, #713). Loads the Book, checks it has a
// PDF, counts the PDF's pages from the page breaks of its Book text, checks the page, and issues the
// Reader's Handle for the file's current version. Without the Book text the page still opens, its page
// count unknown. Domain + ports only.
import type { BookNotFound } from "../domain/book/book-details.js";
import type { RangePastEnd } from "../domain/book/format-range.js";
import type { ContentServerError } from "../domain/content-server/content-server-error.js";
import type { Result } from "../domain/kernel/result.js";
import type { InLibrary } from "../domain/library/in-library.js";
import type { LibraryNotFound } from "../domain/library/library-choice.js";
import type { NoPdf, PageOutOfRange, ShownBook } from "../domain/widget/reader-text.js";
import type { SignerUnavailable } from "./issue-widget-handle.js";
import type { BookTextSource } from "./ports/book-text.js";
import type { ContentServer } from "./ports/content-server.js";
import type { BookResolver } from "./ports/library-resolver.js";
import type { Signer } from "./ports/runtime.js";

type ShowBookServer = Pick<ContentServer, "book" | "formatRange">;

export interface ShowBookPorts {
  server: ShowBookServer;
  libraries: BookResolver;
  texts: BookTextSource;
  signer: Signer;
}

export interface ShowBookRequest {
  /** Numeric book id, or a uuid, bare or as `uuid:…`. */
  bookId: number | string;
  /** Library ID or display name; omitted = the default one. */
  library?: string | undefined;
  /** The PDF page to open, from 1; omitted = 1. */
  page?: number | undefined;
  /** The tool call's signal, for the Book text's conversion. */
  signal?: AbortSignal | undefined;
}

/** The Book opened, and the Reader's Handle; a Signer that cannot sign costs the Reader, not the result. */
export interface ShowBookResult extends ShownBook {
  handle: Result<string, SignerUnavailable>;
}

export type ShowBookError =
  | ContentServerError
  | LibraryNotFound
  | InLibrary<ContentServerError | BookNotFound | NoPdf | PageOutOfRange | RangePastEnd>;

export function showBook(
  _ports: ShowBookPorts,
  _request: ShowBookRequest,
): Promise<Result<ShowBookResult, ShowBookError>> {
  throw new Error("not implemented");
}

/** showBook bound to its ports: what the tool injects (ADR-0021). */
export type ShowBook = (request: ShowBookRequest) => Promise<Result<ShowBookResult, ShowBookError>>;

/** Binds showBook to its ports; the Slice module calls it through provideOverPorts. */
export const createShowBook =
  (ports: ShowBookPorts): ShowBook =>
  (request) =>
    showBook(ports, request);

/** DI token for {@link ShowBook}. */
export const SHOW_BOOK = Symbol("ShowBook");

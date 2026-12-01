// Use-case: the Book card of a Widget handle (ADR-0012). Stub for the RED commit of #24.
import type { BookDetails } from "../domain/book/book-details.js";
import type { BookCover } from "../domain/book/book.js";
import type { Result } from "../domain/kernel/result.js";
import type { InvalidHandle } from "../domain/widget/widget-handle.js";
import type { GetBookError, GetBookPorts } from "./get-book.js";
import type { Signer } from "./ports/runtime.js";

export interface BookCardPorts extends GetBookPorts {
  signer: Signer;
}

export interface BookCardRequest {
  handle: string;
}

/** A link that downloads one Format from the Content Server. */
export interface FormatDownload {
  format: string;
  url: string;
}

/** What the Book card shows. */
export interface BookCard {
  details: BookDetails;
  downloads: FormatDownload[];
  cover: BookCover | null;
}

export type BookCardError = InvalidHandle | GetBookError;

/** bookCard bound to its ports: what the tool injects (ADR-0021). */
export type BookCardOf = (request: BookCardRequest) => Promise<Result<BookCard, BookCardError>>;

/** Binds bookCard to its ports. */
export const createBookCard =
  (ports: BookCardPorts): BookCardOf =>
  () => {
    throw new Error(`not implemented: book card over ${ports.settings.serverUrl}`);
  };

/** DI token for {@link BookCardOf}. */
export const BOOK_CARD = Symbol("BookCard");

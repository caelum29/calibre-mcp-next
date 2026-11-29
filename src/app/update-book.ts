// Use-case: set the Fields of one Book (calibre_update_book). Reads the Book first (its Library is
// resolved for a write, ADR-0026), sends one set-fields write (ADR-0025), and after a write with no
// answer checks one read of the Book before it reports an Unconfirmed write (ADR-0027). Domain + ports only.
import type { BookNotFound } from "../domain/book/book-details.js";
import type { ContentServerError } from "../domain/content-server/content-server-error.js";
import type { InLibrary } from "../domain/library/in-library.js";
import type { LibraryNotFound } from "../domain/library/library-choice.js";
import type { Result } from "../domain/kernel/result.js";
import type { BookUpdate, FieldEdits, InvalidInput } from "../domain/write/book-update.js";
import type { ContentServer, ContentServerWrites } from "./ports/content-server.js";
import type { LibraryResolver } from "./ports/library-resolver.js";

export interface UpdateBookPorts {
  server: ContentServer;
  writes: ContentServerWrites;
  libraries: LibraryResolver;
}

export interface UpdateBookRequest {
  /** Numeric book id. */
  id: number;
  /** Library ID or display name; omitted = the only Library, refused while more are served (ADR-0026). */
  library?: string | undefined;
  fields: FieldEdits;
}

export type UpdateBookError =
  | ContentServerError
  | LibraryNotFound
  | InvalidInput
  | InLibrary<ContentServerError | BookNotFound | InvalidInput>;

export async function updateBook(
  ports: UpdateBookPorts,
  request: UpdateBookRequest,
): Promise<Result<BookUpdate, UpdateBookError>> {
  await Promise.resolve();
  throw new Error(`not implemented: updateBook(${request.id}, ${Object.keys(ports).join(",")})`);
}

/** updateBook bound to its ports: what the tool injects (ADR-0021). */
export type UpdateBook = (request: UpdateBookRequest) => Promise<Result<BookUpdate, UpdateBookError>>;

/** Binds updateBook to its ports; the Write module calls it through provideOverPorts. */
export const createUpdateBook =
  (ports: UpdateBookPorts): UpdateBook =>
  (request) =>
    updateBook(ports, request);

/** DI token for {@link UpdateBook}. */
export const UPDATE_BOOK = Symbol("UpdateBook");

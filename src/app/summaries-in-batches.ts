// Book summaries of any number of ids, read a batch at a time so each request's URL stays short. The
// bulk update and the author rename Preview read every Book they reach this way, never one request per
// Book (ADR-0035, ADR-0037). Domain + ports only.
import type { BookSnapshot } from "../domain/book/book.js";
import type { ContentServerError } from "../domain/content-server/content-server-error.js";
import { ok, type Result } from "../domain/kernel/result.js";
import type { ContentServer } from "./ports/content-server.js";

/** Ids per Book summaries read: keeps each request's URL short. */
const SUMMARY_BATCH = 100;

/** The Books of `ids` that exist, in the order Calibre answers each batch. */
export async function summariesInBatches(
  server: Pick<ContentServer, "bookSummaries">,
  libraryId: string,
  ids: readonly number[],
): Promise<Result<BookSnapshot[], ContentServerError>> {
  const books: BookSnapshot[] = [];
  for (let at = 0; at < ids.length; at += SUMMARY_BATCH) {
    // Sequential on purpose: one request at a time on the Content Server.
    const batch = await server.bookSummaries(libraryId, ids.slice(at, at + SUMMARY_BATCH));
    if (!batch.ok) return batch;
    books.push(...batch.value);
  }
  return ok(books);
}

// The reads of calibre_update_books (#243, #244): every page of a search up to its cap, the Book
// summaries of a Selection in batches, and the Library's spelling of a tag (ADR-0035). Ports only:
// the use-case in update-books.ts decides what they mean.
import type { BookSnapshot } from "../domain/book/book.js";
import type { ContentServerError } from "../domain/content-server/content-server-error.js";
import { ok, type Result } from "../domain/kernel/result.js";
import { exactTagQuery, MAX_QUERY_BOOKS } from "../domain/write/bulk-update.js";
import { sameItemName } from "../domain/write/field-values.js";
import type { ContentServer } from "./ports/content-server.js";

/** The Content Server and the Library a call resolved: what every read works in. */
export interface ReadScope {
  ports: { server: ContentServer };
  libraryId: string;
}

/** The Books a search finds, as the Content Server has them; none read past MAX_QUERY_BOOKS. */
export async function readSearch(
  scope: ReadScope,
  query: string,
): Promise<Result<{ total: number; books: BookSnapshot[] }, ContentServerError>> {
  const matched = await searchAll(scope, query);
  if (!matched.ok) return matched;
  const { total, ids } = matched.value;
  const books = await summariesOf(scope, ids);
  return books.ok ? ok({ total, books: books.value }) : books;
}

/** The ids a search finds, every page of them, unless it finds more than MAX_QUERY_BOOKS. */
async function searchAll(
  { ports, libraryId }: ReadScope,
  query: string,
): Promise<Result<{ total: number; ids: number[] }, ContentServerError>> {
  const first = await ports.server.search(libraryId, query, { offset: 0, limit: MAX_QUERY_BOOKS });
  if (!first.ok) return first;
  const { total } = first.value;
  // Over the cap the call is refused, so the rest of the ids are never fetched.
  if (total > MAX_QUERY_BOOKS) return ok({ total, ids: [] });
  const ids = [...first.value.bookIds];
  // Sequential on purpose: each page starts where the last one ended.
  while (ids.length < total) {
    const page = await ports.server.search(libraryId, query, { offset: ids.length, limit: total - ids.length });
    if (!page.ok) return page;
    // The search found fewer Books while it was paged: what it found is the Selection.
    if (page.value.bookIds.length === 0) break;
    ids.push(...page.value.bookIds);
  }
  return ok({ total, ids });
}

/** Ids per Book summaries read: keeps each request's URL short. */
const SUMMARY_BATCH = 100;

/** The Books of `ids` that exist, in id order, read in batches. */
export async function summariesOf(
  { ports, libraryId }: ReadScope,
  ids: readonly number[],
): Promise<Result<BookSnapshot[], ContentServerError>> {
  const books: BookSnapshot[] = [];
  for (let at = 0; at < ids.length; at += SUMMARY_BATCH) {
    // Sequential on purpose: one request at a time on the Content Server.
    const batch = await ports.server.bookSummaries(libraryId, ids.slice(at, at + SUMMARY_BATCH));
    if (!batch.ok) return batch;
    books.push(...batch.value);
  }
  return ok(books.toSorted((a, b) => a.id - b.id));
}

/**
 * Each tag in the spelling the Library already uses: from `known` (the Selection's tags) first,
 * else from one Book an exact tag search finds; a tag the Library lacks keeps the caller's spelling.
 * Calibre keeps one tag per name in any case, so another spelling would rename it everywhere (#332).
 */
export async function librarySpellings(
  scope: ReadScope,
  tags: readonly string[],
  known: readonly string[],
): Promise<Result<Map<string, string>, ContentServerError>> {
  const spellings = new Map<string, string>();
  // One tag at a time: a call names a few tags, and the first failed search ends the Preview.
  for (const tag of tags) {
    const local = known.find((k) => sameItemName(k, tag));
    const found = local === undefined ? await librarySpelling(scope, tag) : ok(local);
    if (!found.ok) return found;
    spellings.set(tag, found.value);
  }
  return ok(spellings);
}

async function librarySpelling(
  { ports, libraryId }: ReadScope,
  tag: string,
): Promise<Result<string, ContentServerError>> {
  const page = await ports.server.search(libraryId, exactTagQuery(tag), { offset: 0, limit: 1 });
  if (!page.ok) return page;
  const id = page.value.bookIds[0];
  if (id === undefined) return ok(tag);
  const found = await ports.server.bookSummaries(libraryId, [id]);
  if (!found.ok) return found;
  return ok(found.value[0]?.tags.find((t) => sameItemName(t, tag)) ?? tag);
}

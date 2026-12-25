// The Book records capability of the ContentServer port (ADR-0046): a Search page, the summaries of
// a list of Books, and one Book's full record. The search itself is the shared one in
// adapter-reads.ts, which Full text counts a restriction with too.
import type { ContentServer } from "../../app/ports/content-server.js";
import type { BookSummaryRecord } from "../../domain/book/book.js";
import type { ContentServerError } from "../../domain/content-server/content-server-error.js";
import type { JsonObject } from "../../domain/kernel/json.js";
import { ok, type Result } from "../../domain/kernel/result.js";
import type { AdapterReads } from "./adapter-reads.js";
import { parseBookJson, parseSettableFields, summaryExtras } from "./book-json.js";
import type { ReadDatatype } from "./datatype.js";

/** Ids per `/ajax/books` request: keeps each request's URL short. */
const SUMMARY_BATCH = 100;

/** The port's Book records calls, read with `reads`. */
export function bookRecordsOver(reads: AdapterReads): Pick<ContentServer, "search" | "bookSummaries" | "book"> {
  const { get, getJson, jsonOf, unreadable, readDatatypeIn, search } = reads;
  /** The Books one request answers for. */
  async function summaryBatch(
    libraryId: string,
    ids: readonly number[],
  ): Promise<Result<BookSummaryRecord[], ContentServerError>> {
    const res = await getJson(`/ajax/books/${encodeURIComponent(libraryId)}?ids=${ids.join(",")}`);
    if (!res.ok) return res;
    const parsed = parseBookSummaries(res.value.json, ids, readDatatypeIn(libraryId));
    return parsed ? ok(parsed) : unreadable();
  }
  return {
    search,
    async bookSummaries(libraryId, ids) {
      const books: BookSummaryRecord[] = [];
      for (let at = 0; at < ids.length; at += SUMMARY_BATCH) {
        // Sequential on purpose: one request at a time on the Content Server.
        const batch = await summaryBatch(libraryId, ids.slice(at, at + SUMMARY_BATCH));
        if (!batch.ok) return batch;
        books.push(...batch.value);
      }
      return ok(books);
    },
    async book(libraryId, id) {
      const outcome = await get(`/ajax/book/${id}/${encodeURIComponent(libraryId)}`);
      if (!outcome.ok) return outcome;
      // Calibre answers 404 with this text for an id the Library does not have.
      if (outcome.value.status === 404 && outcome.value.text.startsWith("No book with id")) return ok(undefined);
      const res = jsonOf(outcome.value);
      if (!res.ok) return res;
      const parsed = parseBookJson(res.value.json, id, readDatatypeIn(libraryId));
      return parsed ? ok(parsed) : unreadable();
    },
  };
}

const isRecord = (value: unknown): value is JsonObject =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const isStringList = (value: unknown): value is string[] =>
  Array.isArray(value) && value.every((item) => typeof item === "string");

/** `/ajax/books` maps each id to its metadata, or to null when no Book has that id. */
function parseBookSummaries(
  json: unknown,
  ids: readonly number[],
  readDatatype: ReadDatatype,
): BookSummaryRecord[] | undefined {
  if (!isRecord(json)) return undefined;
  const summaries: BookSummaryRecord[] = [];
  for (const id of ids) {
    const entry = json[String(id)];
    if (entry === undefined || entry === null) continue;
    if (!isRecord(entry)) return undefined;
    const { title, authors, last_modified: lastModified, tags, timestamp: added } = entry;
    if (typeof title !== "string" || !isStringList(authors) || !isStringList(tags)) return undefined;
    // A Preview binds its Confirmation to last_modified (#34): a summary without one is unreadable.
    // So is one without tags: a bulk tag change would otherwise write the added tags over them (#243).
    // Calibre gives every Book a timestamp, the date it was added (#179).
    if (typeof lastModified !== "string" || typeof added !== "string") return undefined;
    // The Fields a bulk update sets: its Preview diffs against them, so an unreadable one is unreadable (#246).
    const fields = parseSettableFields(entry, readDatatype);
    if (!fields) return undefined;
    // What the Metadata checks (#456, #458) and calibre_find_duplicates (#490) read of a summary.
    const extras = summaryExtras(entry);
    if (!extras) return undefined;
    summaries.push({
      id,
      title,
      authors,
      lastModified,
      added,
      tags,
      ...extras,
      ...fields,
    });
  }
  return summaries;
}

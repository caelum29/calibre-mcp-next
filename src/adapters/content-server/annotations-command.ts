// Calibre's `annotations` command (#180, module version 1, Calibre 9.18+): the arguments of a `get`
// (one Book's list, newest first) or a `search` (full-text, best first), and the Annotations it
// answers. Shapes as #177 recorded them on Calibre 9.20 (docs/test-library.md).
import type { Annotation, AnnotationSearch, StoredAnnotation } from "../../domain/annotations/annotation.js";
import type { ContentServerError } from "../../domain/content-server/content-server-error.js";
import type { JsonObject, JsonValue } from "../../domain/kernel/json.js";
import { err, ok, type Result } from "../../domain/kernel/result.js";
import { cdbRequest, readCdbAnswer, type CdbCommand } from "./cdb-command.js";
import type { Answer, TransportRequest } from "./http/transport.js";

const ANNOTATIONS: CdbCommand = { name: "annotations", version: 1, since: "9.18" };

/** The POST of one search: `get` without a query, `search` with one, stemming on as Calibre's own default. */
export function annotationsRequest(libraryId: string, search: AnnotationSearch): TransportRequest {
  // Calibre's arguments: Book search, type, user type, user (null = any), then the query and stemming.
  const books = search.bookId === undefined ? null : `id:${search.bookId}`;
  const filters = [books, search.type ?? null, null, null];
  return search.query === undefined
    ? cdbRequest(libraryId, ANNOTATIONS, ["get", ...filters])
    : cdbRequest(libraryId, ANNOTATIONS, ["search", ...filters, search.query, true]);
}

/** The Annotations Calibre found, or why it found none. */
export function parseAnnotationsAnswer(
  url: string,
  search: AnnotationSearch,
  answer: Answer,
): Result<StoredAnnotation[], ContentServerError> {
  const reply = readCdbAnswer(url, ANNOTATIONS, answer);
  if (!reply.ok) return reply;
  const { status } = answer;
  if (!reply.value.done) {
    // A `search` is refused only for its query: the Book search is an id, which always parses.
    const { message: reason } = reply.value;
    return search.query === undefined
      ? err({ code: "server_error", retryable: false, url, status, reason })
      : err({ code: "invalid_query", retryable: false, url, query: search.query, reason });
  }
  const annotations = annotationsOf(reply.value.value);
  return annotations ? ok(annotations) : err({ code: "bad_response", retryable: false, url, status });
}

const isRecord = (value: unknown): value is JsonObject =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const isId = (value: unknown): value is number => typeof value === "number" && Number.isSafeInteger(value);

const isStringList = (value: JsonValue): value is string[] =>
  Array.isArray(value) && value.every((item) => typeof item === "string");

/** `[<annotations>, {<book id>: <title>}]`; undefined for any other shape. */
function annotationsOf(value: unknown): StoredAnnotation[] | undefined {
  if (!Array.isArray(value)) return undefined;
  const rows: unknown = value[0];
  const titles: unknown = value[1];
  if (!Array.isArray(rows) || !isRecord(titles)) return undefined;
  const stored: StoredAnnotation[] = [];
  for (const row of rows) {
    const parsed = rowOf(row, titles);
    if (parsed === undefined) return undefined;
    // A type the viewers do not make (none in Calibre 9.20) is skipped, not a failure of the whole list.
    if (parsed !== null) stored.push(parsed);
  }
  return stored;
}

/** One row: the stored Annotation, null for a type this server does not show, undefined when unreadable. */
function rowOf(row: unknown, titles: JsonObject): StoredAnnotation | null | undefined {
  if (!isRecord(row) || !isRecord(row["annotation"])) return undefined;
  const { id, book_id: bookId, format, user_type: userType, user, annotation } = row;
  if (!isId(id) || !isId(bookId)) return undefined;
  // Calibre keeps a removed Annotation as a skeleton for merging; the domain drops it.
  if (annotation["removed"] === true) return { id, bookId, removed: true };
  if (typeof format !== "string" || typeof userType !== "string" || typeof user !== "string") return undefined;
  const title = titles[String(bookId)];
  const madeBy = readerOf(userType, user);
  // A reader Calibre 9.20 does not have is skipped, not shown as the desktop viewer.
  if (madeBy === undefined) return null;
  const own = contentOf(annotation);
  if (own === undefined || own === null) return own;
  return {
    id,
    bookId,
    bookTitle: typeof title === "string" ? title : `Book ${bookId}`,
    format: format.toUpperCase(),
    ...own,
    madeBy,
  };
}

/** Calibre's `local:viewer` is the desktop viewer, `web:<name>` a user of the web reader. */
function readerOf(userType: string, user: string): Annotation["madeBy"] | undefined {
  if (userType === "web") return { reader: "web", user };
  return userType === "local" ? { reader: "desktop" } : undefined;
}

type Content = Pick<Annotation, "type" | "text" | "note" | "chapter" | "timestamp">;

/** What a highlight or bookmark says; null for another type, undefined when unreadable. */
function contentOf(annotation: JsonObject): Content | null | undefined {
  const { type, timestamp } = annotation;
  if (typeof timestamp !== "string") return undefined;
  if (type === "bookmark") {
    const { title } = annotation;
    return typeof title === "string" ? { type, text: title, note: null, chapter: [], timestamp } : undefined;
  }
  if (type !== "highlight") return null;
  const { highlighted_text: text = "", notes = "", toc_family_titles: chapter = [] } = annotation;
  if (typeof text !== "string" || typeof notes !== "string" || !isStringList(chapter)) return undefined;
  return { type, text, note: notes === "" ? null : notes, chapter, timestamp };
}

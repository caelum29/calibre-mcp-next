// The ContentServerWrites port over HTTP (ADR-0002, ADR-0025): set-fields, add-book, delete-books, `items`, a
// merge's file steps (book-file-writes.ts) and `saved_searches` (saved-searches-command.ts), each sent once over the read port's transport and login. Ratings are
// stars at the port and twice that in Calibre, a custom rating column's too: this adapter converts both ways.
import type {
  ContentServer,
  ContentServerSettings,
  ContentServerWrites,
  SetFieldsCall,
} from "../../app/ports/content-server.js";
import type { ContentServerError } from "../../domain/content-server/content-server-error.js";
import type { JsonObject, JsonValue } from "../../domain/kernel/json.js";
import { err, ok, type Result } from "../../domain/kernel/result.js";
import type { FieldChanges, StoredFields } from "../../domain/write/field-values.js";
import type { NamedBook, UploadAnswer } from "../../domain/write/upload.js";
import { contentServerOver, NO_RETRY_LOG, type ContentServerLog } from "./content-server.js";
import { dataUrl, fileWritesOver, UPLOAD_TIMEOUT_MS } from "./book-file-writes.js";
import { itemsRequest, parseItemsAnswer } from "./items-command.js";
import { savedSearchWritesOver } from "./saved-searches-command.js";
import { virtualLibraryWritesOver } from "./virtual-libraries-command.js";
import { createTransport, type Transport } from "./http/transport.js";
import { realClock, type Clock } from "./http/clock.js";
import { isRatingField, parseStoredFields } from "./stored-fields-json.js";

/** ADR-0025: one attempt, 10 seconds, for set-fields. */
const SET_FIELDS_TIMEOUT_MS = 10_000;
/** ADR-0025: one attempt, 10 seconds, for delete-books. */
const DELETE_BOOKS_TIMEOUT_MS = 10_000;
/** One attempt, 30 seconds, for items: one call changes every Book that carries the item (#240). */
const ITEMS_TIMEOUT_MS = 30_000;

/** The read port and the write port of one Content Server. */
export interface ContentServerPorts {
  server: ContentServer;
  writes: ContentServerWrites;
}

/** Both Content Server ports over one transport, reporting retries to `log`, timed by `clock`. */
export function createContentServerPorts(
  settings: ContentServerSettings,
  log: ContentServerLog = NO_RETRY_LOG,
  clock: Clock = realClock,
): ContentServerPorts {
  const transport = createTransport(settings, log, clock);
  return { server: contentServerOver(transport, log, clock), writes: writesOver(transport) };
}

const isRecord = (value: unknown): value is JsonObject =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/** The changes as set-fields takes them: a rating, and each custom rating column, in Calibre's half-star units. */
function calibreChanges(changes: FieldChanges, ratingColumns: readonly string[]): JsonObject {
  const json: JsonObject = { ...changes };
  for (const [field, stars] of Object.entries(changes)) {
    if (isRatingField(field, ratingColumns) && typeof stars === "number") json[field] = stars * 2;
  }
  return json;
}

const strings = (value: JsonValue | undefined): string[] =>
  Array.isArray(value) ? value.filter((v): v is string => typeof v === "string") : [];

/** Title and authors as Calibre names a Book in an add-book answer; a missing one reads as empty. */
const namedBook = (json: JsonObject): NamedBook => ({
  title: typeof json["title"] === "string" ? json["title"] : "",
  authors: strings(json["authors"]),
});

/**
 * Calibre's add-book answer: `book_id` for a Book it added, else `duplicates` naming the Books with
 * the same title and authors (#31 live probe). Undefined for anything else.
 */
function uploadAnswerOf(json: unknown): UploadAnswer | undefined {
  if (!isRecord(json)) return undefined;
  const { book_id: bookId, duplicates } = json;
  if (typeof bookId === "number") return { ...namedBook(json), added: true, bookId };
  if (bookId !== undefined || !Array.isArray(duplicates)) return undefined;
  return { ...namedBook(json), added: false, duplicates: duplicates.filter(isRecord).map(namedBook) };
}

/** The add-book answer of a 200; undefined when it is no 200, no JSON, or not that shape. */
function parseUploadAnswer(answer: { status: number; text: string }): UploadAnswer | undefined {
  if (answer.status !== 200) return undefined;
  let json: unknown;
  try {
    json = JSON.parse(answer.text);
  } catch {
    return undefined;
  }
  return uploadAnswerOf(json);
}

function writesOver(transport: Transport): ContentServerWrites {
  // Calibre echoes the job id and never reuses it for anything: a counter per adapter is enough.
  let jobs = 0;
  const unreadable = (status: number) =>
    err<ContentServerError>({ code: "bad_response", retryable: false, url: transport.url, status });

  return {
    async setFields({
      libraryId,
      bookId,
      changes,
      ratingColumns = [],
      cover,
    }: SetFieldsCall): Promise<Result<StoredFields, ContentServerError>> {
      // the cover is a Field of set-fields too (#489): replaced whole, as every other Field
      const sent = {
        ...calibreChanges(changes, ratingColumns),
        ...(cover && { cover: dataUrl(cover.bytes, cover.mimeType) }),
      };
      const body: JsonValue = { changes: sent, loaded_book_ids: [bookId] };
      const target = `/cdb/set-fields/${bookId}/${encodeURIComponent(libraryId)}`;
      const outcome = await transport.write({ method: "POST", target, body: { json: body } }, SET_FIELDS_TIMEOUT_MS);
      if (!outcome.ok) return outcome;
      const { status, text } = outcome.value;
      // A 2xx is a Committed write: a Book this server cannot read is still stored.
      if (status !== 200) return unreadable(status);
      let json: unknown;
      try {
        json = JSON.parse(text);
      } catch {
        return unreadable(status);
      }
      // Calibre answers {"<book id>": <the Book as stored>}, the Book null for an id it lacks.
      const stored = isRecord(json) ? json[String(bookId)] : undefined;
      return isRecord(stored) ? ok(parseStoredFields(stored, ratingColumns)) : unreadable(status);
    },
    async addBook(libraryId, file, allowDuplicate): Promise<Result<UploadAnswer, ContentServerError>> {
      jobs += 1;
      const duplicates = allowDuplicate ? "y" : "n";
      const target = `/cdb/add-book/${jobs}/${duplicates}/${encodeURIComponent(file.name)}/${encodeURIComponent(libraryId)}`;
      const outcome = await transport.write({ method: "POST", target, body: { bytes: file.bytes } }, UPLOAD_TIMEOUT_MS);
      if (!outcome.ok) return outcome;
      // A 2xx is a Committed write even when this server cannot read the answer.
      const answer = parseUploadAnswer(outcome.value);
      return answer ? ok(answer) : unreadable(outcome.value.status);
    },
    async deleteBooks(libraryId, ids): Promise<Result<void, ContentServerError>> {
      const target = `/cdb/delete-books/${ids.join(",")}/${encodeURIComponent(libraryId)}`;
      const outcome = await transport.write({ method: "POST", target }, DELETE_BOOKS_TIMEOUT_MS);
      if (!outcome.ok) return outcome;
      // Calibre answers 200 {} whether or not the ids were Books (#31 live probe): nothing more to read.
      return outcome.value.status === 200 ? ok(undefined) : unreadable(outcome.value.status);
    },
    ...fileWritesOver(transport),
    ...savedSearchWritesOver(transport),
    ...virtualLibraryWritesOver(transport),
    async changeCategoryItem(libraryId, change): Promise<Result<number, ContentServerError>> {
      const outcome = await transport.write(itemsRequest(libraryId, change), ITEMS_TIMEOUT_MS);
      return outcome.ok ? parseItemsAnswer(transport.url, outcome.value) : outcome;
    },
  };
}

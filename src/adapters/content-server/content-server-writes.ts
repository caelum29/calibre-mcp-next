// The ContentServerWrites port over HTTP (ADR-0002, ADR-0025): `/cdb/set-fields`, sent once through
// the one transport the read port uses too, so both share one login. Calibre stores a rating as
// twice its stars; this adapter converts both ways, so the port speaks the stars of /ajax/book.
import type { ContentServer, ContentServerSettings, ContentServerWrites } from "../../app/ports/content-server.js";
import type { ContentServerError } from "../../domain/content-server/content-server-error.js";
import type { JsonObject, JsonValue } from "../../domain/kernel/json.js";
import { err, ok, type Result } from "../../domain/kernel/result.js";
import type { FieldChanges, StoredFields } from "../../domain/write/field-values.js";
import { contentServerOver, NO_RETRY_LOG } from "./content-server.js";
import { createTransport, type RetryLog, type Transport } from "./http/transport.js";
import { realClock, type Clock } from "./http/clock.js";
import { parseStoredFields } from "./stored-fields-json.js";

/** ADR-0025: one attempt, 10 seconds, for set-fields. */
const SET_FIELDS_TIMEOUT_MS = 10_000;

/** The read port and the write port of one Content Server. */
export interface ContentServerPorts {
  server: ContentServer;
  writes: ContentServerWrites;
}

/** Both Content Server ports over one transport, reporting retries to `log`, timed by `clock`. */
export function createContentServerPorts(
  settings: ContentServerSettings,
  log: RetryLog = NO_RETRY_LOG,
  clock: Clock = realClock,
): ContentServerPorts {
  const transport = createTransport(settings, log, clock);
  return { server: contentServerOver(transport), writes: writesOver(transport) };
}

const isRecord = (value: unknown): value is JsonObject =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/** The changes as set-fields takes them: a rating in Calibre's half-star units. */
function calibreChanges(changes: FieldChanges): JsonObject {
  const json: JsonObject = { ...changes };
  const { rating } = changes;
  if (typeof rating === "number") json["rating"] = rating * 2;
  return json;
}

function writesOver(transport: Transport): ContentServerWrites {
  const unreadable = (status: number) =>
    err<ContentServerError>({ code: "bad_response", retryable: false, url: transport.url, status });

  return {
    async setFields(libraryId, bookId, changes): Promise<Result<StoredFields, ContentServerError>> {
      const body: JsonValue = { changes: calibreChanges(changes), loaded_book_ids: [bookId] };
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
      return isRecord(stored) ? ok(parseStoredFields(stored)) : unreadable(status);
    },
    addBook(libraryId, file) {
      throw new Error(`not implemented: addBook(${libraryId}, ${file.name}) over ${transport.url}`);
    },
  };
}

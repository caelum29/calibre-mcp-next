// The file steps of a Book merge on the ContentServerWrites port (#489, ADR-0043): a Format added through
// `/cdb/set-fields` `added_formats` and a Data file through `/data-files/upload`, each a base64 data URL
// inside JSON, each sent once (ADR-0025). The cover is a Field of set-fields, so its data URL is built here too.
import type { ContentServerWrites } from "../../app/ports/content-server.js";
import { DATA_FILES_SINCE, type DataFile, type FormatSize } from "../../domain/book/book-files.js";
import type { ContentServerError } from "../../domain/content-server/content-server-error.js";
import type { JsonObject } from "../../domain/kernel/json.js";
import { err, ok, type Result } from "../../domain/kernel/result.js";
import { parseDataFiles } from "./book-metadata-json.js";
import { reasonOf, type Answer, type Transport } from "./http/transport.js";

/**
 * One attempt, 120 seconds, as add-book has (ADR-0025): a Format or a Data file is an upload as large as
 * a Book's file. #489 added a 56 MB PDF in 0.6 s on loopback.
 */
const UPLOAD_TIMEOUT_MS = 120_000;

/** A file as set-fields and `/data-files/upload` take it: a base64 data URL; Calibre reads only the part after the comma. */
export const dataUrl = (bytes: Uint8Array, mimeType = "application/octet-stream"): string =>
  `data:${mimeType};base64,${Buffer.from(bytes).toString("base64")}`;

const isRecord = (value: unknown): value is JsonObject =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/** The JSON object of an answer; undefined for anything else. */
function objectOf(text: string): JsonObject | undefined {
  try {
    const json: unknown = JSON.parse(text);
    return isRecord(json) ? json : undefined;
  } catch {
    return undefined;
  }
}

/** The Book's Formats with their stored sizes, from set-fields' `{"<id>": {formats, format_sizes}}`. */
function formatSizesOf(json: JsonObject | undefined, bookId: number): FormatSize[] | undefined {
  const book = json?.[String(bookId)];
  if (!isRecord(book)) return undefined;
  const { formats, format_sizes: sizes } = book;
  if (!Array.isArray(formats) || !isRecord(sizes)) return undefined;
  const listed = formats.map((format) => ({ format, size: typeof format === "string" ? sizes[format] : undefined }));
  return listed.every((f): f is FormatSize => typeof f.format === "string" && typeof f.size === "number")
    ? listed
    : undefined;
}

/** The upload answer `{error, data_files}`: Calibre's own failure, the Data files after, or undefined. */
function uploadAnswerOf(url: string, text: string): Result<DataFile[] | undefined, ContentServerError> {
  const json = objectOf(text);
  if (!json || typeof json["error"] !== "string" || !isRecord(json["data_files"])) return ok(undefined);
  if (json["error"] !== "") {
    return err({ code: "server_error", retryable: false, url, status: 200, reason: reasonOf(json["error"]) });
  }
  return ok(parseDataFiles(json));
}

/**
 * A 404 of a Data file route: an empty one is a Calibre whose router has no such route (before 7.23),
 * one with a text names the missing Book or file.
 */
export function dataFileNotFound(url: string, answer: Pick<Answer, "bytes">): ContentServerError {
  return answer.bytes.length === 0
    ? { code: "calibre_too_old", retryable: false, url, needed: DATA_FILES_SINCE }
    : { code: "bad_response", retryable: false, url, status: 404 };
}

/** `addFormat` and `addDataFile` over `transport`. */
export function fileWritesOver(transport: Transport): Pick<ContentServerWrites, "addFormat" | "addDataFile"> {
  const { url } = transport;
  const unreadable = (status: number) =>
    err<ContentServerError>({ code: "bad_response", retryable: false, url, status });
  return {
    async addFormat({ libraryId, bookId, format, bytes }) {
      const added = [{ ext: format.toLowerCase(), data_url: dataUrl(bytes) }];
      const body = { changes: { added_formats: added }, loaded_book_ids: [bookId] };
      const target = `/cdb/set-fields/${bookId}/${encodeURIComponent(libraryId)}`;
      const outcome = await transport.write({ method: "POST", target, body: { json: body } }, UPLOAD_TIMEOUT_MS);
      if (!outcome.ok) return outcome;
      const { status, text } = outcome.value;
      // A 2xx is a Committed write even when this server cannot read the answer.
      const sizes = status === 200 ? formatSizesOf(objectOf(text), bookId) : undefined;
      return sizes ? ok(sizes) : unreadable(status);
    },
    async addDataFile({ libraryId, bookId, name, bytes }) {
      const target = `/data-files/upload/${bookId}/${encodeURIComponent(libraryId)}`;
      const body = { json: [{ name, data_url: dataUrl(bytes) }] };
      const outcome = await transport.write({ method: "POST", target, body }, UPLOAD_TIMEOUT_MS);
      if (!outcome.ok) return outcome;
      const answer = outcome.value;
      if (answer.status === 404) return err(dataFileNotFound(url, answer));
      if (answer.status !== 200) return unreadable(answer.status);
      const files = uploadAnswerOf(url, answer.text);
      if (!files.ok) return files;
      return files.value ? ok(files.value) : unreadable(200);
    },
  };
}

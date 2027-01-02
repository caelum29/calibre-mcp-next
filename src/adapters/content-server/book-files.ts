// The Book files capability of the ContentServer port (ADR-0046): a Book's cover, whole or as a thumbnail, the list of its Data
// files and one Data file's bytes (#489), and the bytes of one of its Formats, whole or a byte range of it (#712).
import type { ContentServer } from "../../app/ports/content-server.js";
import type { BookCover } from "../../domain/book/book.js";
import { conversionAborted } from "../../domain/book-text/extraction-error.js";
import { COVER_SIZES, DATA_FILES_SINCE } from "../../domain/book/book-files.js";
import type { FormatFile } from "../../domain/book/format-range.js";
import type { ContentServerError } from "../../domain/content-server/content-server-error.js";
import { err, ok, type Result } from "../../domain/kernel/result.js";
import type { AdapterReads } from "./adapter-reads.js";
import { parseDataFiles } from "./book-metadata-json.js";
import type { Answer, Transport } from "./http/transport.js";
import { rangeHeader, readRangeAnswer } from "./format-range-answer.js";

/**
 * A 404 of a Data file route, read or upload: an empty one is a Calibre whose router has no such route
 * (the routes came in 7.23), told to update to the 9.18 every Data file read asks for (#183); one with a
 * text names the missing Book or file (#489).
 */
export function dataFileNotFound(url: string, answer: Pick<Answer, "bytes">): ContentServerError {
  return answer.bytes.length === 0
    ? { code: "calibre_too_old", retryable: false, url, needed: DATA_FILES_SINCE }
    : { code: "bad_response", retryable: false, url, status: 404 };
}

/** `/get/<FORMAT>/<id>/<library>`: one Format file of a Book, the Format upper-cased as Calibre names it. */
const formatTarget = ({ libraryId, bookId, format }: FormatFile): string =>
  `/get/${encodeURIComponent(format.toUpperCase())}/${bookId}/${encodeURIComponent(libraryId)}`;

/** The port's Book files calls, sent through `transport` and read with `reads`. */
export function bookFilesOver(
  transport: Transport,
  reads: AdapterReads,
): Pick<ContentServer, "coverThumbnail" | "cover" | "dataFiles" | "dataFile" | "formatFile" | "formatRange"> {
  const base = transport.url;
  const { get, getJson, unreadable } = reads;
  const coverIn = ({ status, headers, bytes }: Answer): Result<BookCover, ContentServerError> =>
    status === 200
      ? ok({ bytes, mimeType: headers.get("content-type") ?? "image/jpeg" })
      : err({ code: "bad_response", retryable: false, url: base, status });
  return {
    async coverThumbnail(libraryId, id, size = "thumbnail") {
      const outcome = await get(`/get/thumb/${id}/${encodeURIComponent(libraryId)}?sz=${COVER_SIZES[size]}`);
      if (!outcome.ok) return outcome;
      return outcome.value.status === 404 ? ok(undefined) : coverIn(outcome.value);
    },
    async cover(libraryId, id) {
      const outcome = await get(`/get/cover/${id}/${encodeURIComponent(libraryId)}`);
      return outcome.ok ? coverIn(outcome.value) : outcome;
    },
    async dataFiles(libraryId, id) {
      const res = await getJson(`/interface-data/book-metadata/${id}?library_id=${encodeURIComponent(libraryId)}`);
      if (!res.ok) return res;
      const files = parseDataFiles(res.value.json);
      return files ? ok(files) : unreadable();
    },
    async dataFile(libraryId, id, name) {
      // Calibre names a Data file by its path in the Book's folder, as one path segment (#489)
      const path = encodeURIComponent(`data/${name}`);
      const outcome = await get(`/data-files/get/${id}/${path}/${encodeURIComponent(libraryId)}`);
      if (!outcome.ok) return outcome;
      const { status, bytes } = outcome.value;
      if (status === 404) return err(dataFileNotFound(base, outcome.value));
      return status === 200 ? ok(bytes) : err({ code: "bad_response", retryable: false, url: base, status });
    },
    async formatFile(file, limits) {
      const cancelled = () => limits.signal?.aborted === true;
      if (cancelled()) return err(conversionAborted(file.format));
      const outcome = await transport.download({ method: "GET", target: formatTarget(file) }, limits);
      if (cancelled()) return err(conversionAborted(file.format));
      if (!outcome.ok) return outcome;
      const { status, bytes } = outcome.value;
      return status === 200 ? ok(bytes) : err({ code: "bad_response", retryable: false, url: base, status });
    },
    async formatRange(file, range) {
      // one request per range: a reader asks for the next chunk, never for the whole file (ADR-0051)
      const outcome = await transport.read({
        method: "GET",
        target: formatTarget(file),
        range: rangeHeader(range),
      });
      return outcome.ok ? readRangeAnswer(base, range, outcome.value) : outcome;
    },
  };
}

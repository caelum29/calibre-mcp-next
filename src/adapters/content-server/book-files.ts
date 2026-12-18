// The Book files capability of the ContentServer port (ADR-0046): a Book's cover thumbnail, its Data
// files and the bytes of one of them (#489), and the bytes of one of its Formats, whole or a byte range of it (#712).
import type { ContentServer } from "../../app/ports/content-server.js";
import type { FormatFile } from "../../domain/book/format-range.js";
import { err, ok } from "../../domain/kernel/result.js";
import type { AdapterReads } from "./adapter-reads.js";
import { dataFileNotFound } from "./book-file-writes.js";
import { parseDataFiles } from "./book-metadata-json.js";
import type { Transport } from "./http/transport.js";
import { rangeHeader, readRangeAnswer } from "./format-range-answer.js";

/** `/get/<FORMAT>/<id>/<library>`: one Format file of a Book, the Format upper-cased as Calibre names it. */
const formatTarget = ({ libraryId, bookId, format }: FormatFile): string =>
  `/get/${encodeURIComponent(format.toUpperCase())}/${bookId}/${encodeURIComponent(libraryId)}`;

/** The port's Book files calls, sent through `transport` and read with `reads`. */
export function bookFilesOver(
  transport: Transport,
  reads: AdapterReads,
): Pick<ContentServer, "coverThumbnail" | "dataFiles" | "dataFile" | "formatFile" | "formatRange"> {
  const base = transport.url;
  const { get, getJson, unreadable } = reads;
  return {
    async coverThumbnail(libraryId, id) {
      // 268x356: twice the cover board's 134x178 tile, sharp on a Retina screen, as calibre-mcp asked for
      const outcome = await get(`/get/thumb/${id}/${encodeURIComponent(libraryId)}?sz=268x356`);
      if (!outcome.ok) return outcome;
      const { status, headers, bytes } = outcome.value;
      if (status === 404) return ok(undefined);
      if (status !== 200) return err({ code: "bad_response", retryable: false, url: base, status });
      return ok({ bytes, mimeType: headers.get("content-type") ?? "image/jpeg" });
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
    async formatFile(libraryId, id, format) {
      const outcome = await get(formatTarget({ libraryId, bookId: id, format }));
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

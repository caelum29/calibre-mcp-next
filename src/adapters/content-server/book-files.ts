// The Book files capability of the ContentServer port (ADR-0046): a Book's cover thumbnail, its Data
// files and the bytes of one of its Formats, whole or a byte range of it (#712).
import type { ContentServer } from "../../app/ports/content-server.js";
import { err, ok } from "../../domain/kernel/result.js";
import type { AdapterReads } from "./adapter-reads.js";
import { parseDataFiles } from "./book-metadata-json.js";
import type { Transport } from "./http/transport.js";

/** The port's Book files calls, sent through `transport` and read with `reads`. */
export function bookFilesOver(
  transport: Transport,
  reads: AdapterReads,
): Pick<ContentServer, "coverThumbnail" | "dataFiles" | "formatFile" | "formatRange"> {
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
    async formatFile(libraryId, id, format) {
      const outcome = await get(
        `/get/${encodeURIComponent(format.toUpperCase())}/${id}/${encodeURIComponent(libraryId)}`,
      );
      if (!outcome.ok) return outcome;
      const { status, bytes } = outcome.value;
      return status === 200 ? ok(bytes) : err({ code: "bad_response", retryable: false, url: base, status });
    },
    formatRange() {
      throw new Error(`not implemented: formatRange on ${base}`);
    },
  };
}

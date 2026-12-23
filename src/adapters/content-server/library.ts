// The Library capability of the ContentServer port (ADR-0046): the Libraries a Content Server has,
// whether one has full-text search, how many Books it holds, its custom columns, search terms, named
// searches and Virtual libraries, and whether the login may write to it. The Write access probe (#223) returns every failure as part of
// its answer, not as a ContentServerError.
import type { ContentServer } from "../../app/ports/content-server.js";
import { parseServerHeader } from "../../domain/content-server/calibre-version.js";
import { classifyWriteProbe, probeFailed } from "../../domain/content-server/write-access.js";
import type { JsonObject } from "../../domain/kernel/json.js";
import { ok } from "../../domain/kernel/result.js";
import type { AuthScheme, Library, LibraryInfo } from "../../domain/library/library.js";
import type { AdapterReads } from "./adapter-reads.js";
import { cdbTarget } from "./cdb-command.js";
import { parseCustomColumns, parseSearchTerms } from "./field-metadata-json.js";
import { reasonOf, type Transport } from "./http/transport.js";
import { definitionsOf } from "./saved-searches-command.js";

type LibraryReads = Pick<
  ContentServer,
  | "libraryInfo"
  | "ftsEnabled"
  | "bookCount"
  | "customColumns"
  | "searchTerms"
  | "namedSearches"
  | "virtualLibraries"
  | "writeAccess"
>;

const isRecord = (value: unknown): value is JsonObject =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/** The port's Library calls, sent through `transport` and read with `reads`. */
export function libraryOver(transport: Transport, reads: AdapterReads): LibraryReads {
  const { getJson, initDocument, unreadable, readDatatypeIn, namedSearches } = reads;
  return {
    async libraryInfo() {
      const res = await getJson("/ajax/library-info");
      if (!res.ok) return res;
      const info = parseLibraryInfo(res.value.json, res.value.headers, transport.authScheme());
      return info ? ok(info) : unreadable();
    },
    async ftsEnabled(libraryId) {
      const res = await getJson(`/interface-data/init?library_id=${encodeURIComponent(libraryId)}`);
      if (!res.ok) return res;
      const enabled = isRecord(res.value.json) ? res.value.json["fts_enabled"] : undefined;
      return typeof enabled === "boolean" ? ok(enabled) : unreadable();
    },
    async bookCount(libraryId) {
      // A search with zero results is the lightest call that reports the Library's total.
      const res = await getJson(`/ajax/search/${encodeURIComponent(libraryId)}?num=0`);
      if (!res.ok) return res;
      const total = isRecord(res.value.json) ? res.value.json["total_num"] : undefined;
      return typeof total === "number" && Number.isInteger(total) && total >= 0 ? ok(total) : unreadable();
    },
    async customColumns(libraryId) {
      const res = await initDocument(libraryId);
      if (!res.ok) return res;
      const columns = parseCustomColumns(res.value.json, readDatatypeIn(libraryId));
      return columns ? ok(columns) : unreadable();
    },
    async searchTerms(libraryId) {
      const res = await initDocument(libraryId);
      if (!res.ok) return res;
      const terms = parseSearchTerms(res.value.json);
      return terms ? ok(terms) : unreadable();
    },
    namedSearches,
    async virtualLibraries(libraryId) {
      const res = await initDocument(libraryId);
      if (!res.ok) return res;
      const definitions = isRecord(res.value.json) ? definitionsOf(res.value.json["virtual_libraries"]) : undefined;
      return definitions ? ok(definitions) : unreadable();
    },
    async writeAccess(libraryId) {
      // A version no module has: Calibre refuses a login without write access before it reads the
      // version, and answers 404 for the version otherwise, so set_metadata never runs.
      const target = cdbTarget(libraryId, "set_metadata", 999);
      // A 5xx proves nothing either way: handed back to be classified unknown, not retried.
      const outcome = await transport.read({ method: "POST", target }, false);
      if (!outcome.ok) return probeFailed(outcome.error);
      return classifyWriteProbe(outcome.value.status, reasonOf(outcome.value.text));
    },
  };
}

/** Map `/ajax/library-info` JSON plus the Server header; undefined when the shape is wrong. */
function parseLibraryInfo(json: unknown, headers: Headers, authScheme: AuthScheme): LibraryInfo | undefined {
  if (!isRecord(json) || !isRecord(json["library_map"]) || typeof json["default_library"] !== "string") {
    return undefined;
  }
  const libraries: Library[] = [];
  for (const [id, name] of Object.entries(json["library_map"])) {
    if (typeof name !== "string") return undefined;
    libraries.push({ id, name });
  }
  return {
    libraries,
    defaultLibraryId: json["default_library"],
    calibreVersion: parseServerHeader(headers.get("server") ?? undefined),
    authScheme,
  };
}

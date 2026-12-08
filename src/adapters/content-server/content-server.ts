// The ContentServer port over HTTP (ADR-0002): the read endpoints, their targets and what their
// answers mean, sent through the one transport in http/ (ADR-0025), which owns the login, timeouts
// and retries. One exception to plain retries: a 5xx to a search with a non-empty expression is not
// retried but probed once with the empty expression, because Calibre answers 500 to an expression it
// cannot parse. A template search is refused before any request (#172). Expected failures are
// returned as ContentServerError values (ADR-0016), apart from the Write access probe (#223), whose
// every failure is part of its answer.
import type { ContentServer, ContentServerSettings } from "../../app/ports/content-server.js";
import type { BookSummaryRecord } from "../../domain/book/book.js";
import { identifiersOf, parseBookJson, parseSettableFields } from "./book-json.js";
import { parseDataFiles } from "./book-metadata-json.js";
import { annotationsRequest, parseAnnotationsAnswer } from "./annotations-command.js";
import { cdbTarget } from "./cdb-command.js";
import { categoriesTarget, categoryTarget, parseCategories, parseCategoryPage } from "./category-json.js";
import { lookupMetadataOver } from "./metadata-download.js";
import { noteTarget, notesSearchRequest, parseNoteAnswer, parseNotesAnswer } from "./notes-command.js";
import { parseCustomColumns, parseSearchTerms } from "./field-metadata-json.js";
import { datatypeReader, type ReadDatatype } from "./datatype.js";
import type { ServerLog } from "../../app/ports/log.js";
import { parseFtsMatches, parseFtsSnippets } from "./fts-json.js";
import { parseServerHeader } from "../../domain/content-server/calibre-version.js";
import { classifyWriteProbe, probeFailed } from "../../domain/content-server/write-access.js";
import {
  templateSearchRefused,
  unknownSortField,
  type ContentServerError,
} from "../../domain/content-server/content-server-error.js";
import type { JsonObject } from "../../domain/kernel/json.js";
import type { AuthScheme, Library, LibraryInfo } from "../../domain/library/library.js";
import { err, ok, type Result } from "../../domain/kernel/result.js";
import { DEFAULT_BOOK_SORT, type PageRequest, type SearchPage } from "../../domain/book/search.js";
import { sortTerms, type SortTerm } from "../../domain/book/sort.js";
import { isTemplateSearch } from "../../domain/book/search-expression.js";
import {
  createTransport,
  reasonOf,
  serverError,
  type Answer,
  type Outcome,
  type RetryLog,
  type Transport,
} from "./http/transport.js";
import { realClock, type Clock } from "./http/clock.js";

/** Why a search failed with a 5xx while the Library itself answers: Calibre 9.19 gives no body. */
const unparsedReason = (status: number): string =>
  `it answered HTTP ${status} with no reason, as it does for an expression it cannot parse; an unclosed parenthesis is the usual cause`;

const isRecord = (value: unknown): value is JsonObject =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/** The Server log events the Content Server adapter writes: the transport's retries, and #430's datatypes. */
export type ContentServerLog = RetryLog & Pick<ServerLog, "unknownDatatype">;

// For callers that read no log; the composition root always passes the real one.
export const NO_RETRY_LOG: ContentServerLog = {
  contentServerRetry: () => undefined,
  contentServerGaveUp: () => undefined,
  unknownDatatype: () => undefined,
};

/** The ContentServer port over HTTP, reporting retries, give-ups and unknown datatypes to `log`, timed by `clock`. */
export function createContentServer(
  settings: ContentServerSettings,
  log: ContentServerLog = NO_RETRY_LOG,
  clock: Clock = realClock,
): ContentServer {
  return contentServerOver(createTransport(settings, log, clock), log, clock);
}

/**
 * The ContentServer port over a transport another port may share (ADR-0025: one login per process),
 * naming a custom column of a datatype it does not know to `log` (#430), waiting for a metadata
 * lookup on `clock` (#457).
 */
export function contentServerOver(
  transport: Transport,
  log: Pick<ServerLog, "unknownDatatype">,
  clock: Clock = realClock,
): ContentServer {
  const base = transport.url;
  const readDatatypeIn = datatypeReader((event) => log.unknownDatatype(event));
  /** A 200 whose body does not have the shape this adapter reads. */
  const unreadable = () => err<ContentServerError>({ code: "bad_response", retryable: false, url: base, status: 200 });

  /** A GET read; `retry5xx: false` hands a 5xx back as an answer, for the caller to classify. */
  const get = (target: string, retry5xx = true): Promise<Outcome> =>
    transport.read({ method: "GET", target }, retry5xx);

  /**
   * A 5xx to a non-empty expression: if the same Library answers the empty expression, the
   * expression is what Calibre could not parse; otherwise the Content Server is in trouble.
   */
  async function classifyFailedSearch(libraryId: string, query: string, answer: Answer): Promise<Outcome> {
    const probe = await get(searchTarget(libraryId, "", { offset: 0, limit: 0 }));
    if (!probe.ok) return probe;
    if (probe.value.status !== 200) return err(serverError(base, answer.status));
    return invalidQuery(query, unparsedReason(answer.status));
  }

  const invalidQuery = (query: string, reason: string) =>
    err<ContentServerError>({ code: "invalid_query", retryable: false, url: base, query, reason });

  /**
   * A full-text search GET. Calibre answers 428 when the Library has full-text search off and 422
   * to a query FTS5 cannot parse; neither is retried. Markers and snippet size stay Calibre's
   * defaults.
   */
  async function ftsGet(libraryId: string, query: string, path: string): Promise<Result<unknown, ContentServerError>> {
    const outcome = await get(`${path}?library_id=${encodeURIComponent(libraryId)}&query=${encodeURIComponent(query)}`);
    if (!outcome.ok) return outcome;
    const { status, text } = outcome.value;
    if (status === 428) return err({ code: "fts_disabled", retryable: false, url: base, libraryId });
    if (status === 422) return invalidQuery(query, reasonOf(text));
    const res = jsonOf(outcome.value);
    return res.ok ? ok(res.value.json) : res;
  }

  async function getJson(target: string): Promise<Result<{ json: unknown; headers: Headers }, ContentServerError>> {
    const outcome = await get(target);
    return outcome.ok ? jsonOf(outcome.value) : outcome;
  }

  function jsonOf({ status, headers, text }: Answer): Result<{ json: unknown; headers: Headers }, ContentServerError> {
    const bad = err<ContentServerError>({ code: "bad_response", retryable: false, url: base, status });
    if (status !== 200) return bad;
    try {
      const json: unknown = JSON.parse(text);
      return ok({ json, headers });
    } catch {
      return bad;
    }
  }

  return {
    lookupMetadata: lookupMetadataOver(transport, clock),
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
      const res = await getJson(fieldMetadataTarget(libraryId));
      if (!res.ok) return res;
      const columns = parseCustomColumns(res.value.json, readDatatypeIn(libraryId));
      return columns ? ok(columns) : unreadable();
    },
    async searchTerms(libraryId) {
      const res = await getJson(fieldMetadataTarget(libraryId));
      if (!res.ok) return res;
      const terms = parseSearchTerms(res.value.json);
      return terms ? ok(terms) : unreadable();
    },
    async search(libraryId, query, page) {
      // Before Calibre 9.2.1 a template runs inside Calibre and can be python: code, so none is sent
      // on any version; this is where every search leaves, a hand-made cursor's included.
      if (isTemplateSearch(query)) return err(templateSearchRefused(base, query));
      // Only the empty expression keeps 5xx retries: there is nothing in it for the model to fix.
      const first = await get(searchTarget(libraryId, query, page), query === "");
      const outcome =
        first.ok && first.value.status >= 500 ? await classifyFailedSearch(libraryId, query, first.value) : first;
      if (!outcome.ok) return outcome;
      // Calibre 9.19 answers 400 only to a template, with its refusal as the body. The guard above
      // stops one written in the expression; one Calibre finds elsewhere still ends here.
      if (outcome.value.status === 400) {
        return invalidQuery(query, reasonOf(outcome.value.text));
      }
      // Calibre answers 404 `"<sort> is not a valid sort field"` to a Field it cannot sort by (#392).
      if (outcome.value.status === 404 && outcome.value.text.trim().endsWith(UNKNOWN_SORT_FIELD)) {
        return err(unknownSortField(base, query, page.sort ?? DEFAULT_BOOK_SORT));
      }
      const res = jsonOf(outcome.value);
      if (!res.ok) return res;
      const parsed = parseSearchPage(res.value.json);
      return parsed ? ok(parsed) : unreadable();
    },
    async bookSummaries(libraryId, ids) {
      if (ids.length === 0) return ok([]);
      const res = await getJson(`/ajax/books/${encodeURIComponent(libraryId)}?ids=${ids.join(",")}`);
      if (!res.ok) return res;
      const parsed = parseBookSummaries(res.value.json, ids, readDatatypeIn(libraryId));
      return parsed ? ok(parsed) : unreadable();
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
    async ftsSearch(libraryId, query) {
      const res = await ftsGet(libraryId, query, "/fts/search");
      if (!res.ok) return res;
      const parsed = parseFtsMatches(res.value);
      return parsed ? ok(parsed) : unreadable();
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
    async annotations(libraryId, search) {
      const outcome = await transport.read(annotationsRequest(libraryId, search));
      return outcome.ok ? parseAnnotationsAnswer(base, search, outcome.value) : outcome;
    },
    async notes(libraryId, query) {
      const outcome = await transport.read(notesSearchRequest(libraryId, query));
      return outcome.ok ? parseNotesAnswer(base, query, outcome.value) : outcome;
    },
    async note(libraryId, ref) {
      // A 404 names an item or Category Calibre lacks: an answer, not a failure to retry.
      const outcome = await get(noteTarget(libraryId, ref));
      return outcome.ok ? parseNoteAnswer(base, ref, outcome.value) : outcome;
    },
    async categories(libraryId) {
      const res = await getJson(categoriesTarget(libraryId));
      if (!res.ok) return res;
      const parsed = parseCategories(res.value.json);
      return parsed ? ok(parsed) : unreadable();
    },
    async categoryItems(libraryId, category, page) {
      const res = await getJson(categoryTarget(libraryId, category, page));
      if (!res.ok) return res;
      const parsed = parseCategoryPage(res.value.json);
      return parsed ? ok(parsed) : unreadable();
    },
    async ftsSnippets(libraryId, bookId, query) {
      // One Book per call: Calibre holds the Library's lock while it builds snippets.
      const res = await ftsGet(libraryId, query, `/fts/snippets/${bookId}`);
      if (!res.ok) return res;
      const parsed = parseFtsSnippets(res.value, bookId);
      return parsed ? ok(parsed) : unreadable();
    },
  };
}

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
    // The Metadata checks read each Book's ISBN from its summary (#456).
    const identifiers = identifiersOf(entry["identifiers"]);
    if (!identifiers) return undefined;
    summaries.push({ id, title, authors, lastModified, added, tags, identifiers, ...fields });
  }
  return summaries;
}

/** The end of Calibre's 404 text for a Sort that names a Field it cannot sort by. */
const UNKNOWN_SORT_FIELD = "is not a valid sort field";

const isDefaultOrder = (terms: readonly SortTerm[]): boolean =>
  terms.length === 1 && terms[0]?.field === "title" && !terms[0].descending;

/**
 * Calibre's `sort` and `sort_order` as its comma lists, one entry per Field (#392); none for its
 * default, by title, as Calibre's own client sends it. A custom column's `#` is percent-encoded.
 */
function calibreSort(terms: readonly SortTerm[]): string[] {
  if (isDefaultOrder(terms)) return [];
  const fields = terms.map((term) => encodeURIComponent(term.field)).join(",");
  const orders = terms.map((term) => (term.descending ? "desc" : "asc")).join(",");
  return [`sort=${fields}`, `sort_order=${orders}`];
}

/**
 * `/ajax/search/<library>?query=…&num=…&offset=…&sort=…`. The expression is percent-encoded as it
 * is, never rewritten; an empty one, a zero offset and the default order are left out, as Calibre's
 * own client does.
 */
/** num=0: the field metadata without the first page of Books Calibre adds otherwise (#399). */
const fieldMetadataTarget = (libraryId: string): string =>
  `/interface-data/init?library_id=${encodeURIComponent(libraryId)}&num=0`;

function searchTarget(libraryId: string, query: string, page: PageRequest): string {
  const params = [
    ...(query === "" ? [] : [`query=${encodeURIComponent(query)}`]),
    `num=${page.limit}`,
    ...(page.offset > 0 ? [`offset=${page.offset}`] : []),
    ...calibreSort(sortTerms(page.sort ?? DEFAULT_BOOK_SORT)),
  ];
  return `/ajax/search/${encodeURIComponent(libraryId)}?${params.join("&")}`;
}

const isCount = (value: unknown): value is number => typeof value === "number" && Number.isInteger(value) && value >= 0;

function parseSearchPage(json: unknown): SearchPage | undefined {
  if (!isRecord(json)) return undefined;
  const total = json["total_num"];
  const ids = json["book_ids"];
  if (!isCount(total) || !Array.isArray(ids) || !ids.every(isCount)) return undefined;
  return { total, bookIds: ids };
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

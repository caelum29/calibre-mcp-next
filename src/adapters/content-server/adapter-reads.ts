// What the Content Server adapter's capability builders share (ADR-0046), built once from the
// transport: a GET and how an answer is read or refused, the init document, the datatype reader, and the search that
// Book records offers and Full text counts a restriction with. One exception to plain retries lives
// here: a 5xx to a search with a non-empty expression is not retried but probed once with the empty
// expression, because Calibre up to 9.21 answers 500 to an expression it cannot parse. From 9.22 on it
// answers 400 with its reason, which needs no probe (#1020). A template search is refused before any
// request (#172).
import type { ContentServer } from "../../app/ports/content-server.js";
import type { ServerLog } from "../../app/ports/log.js";
import { DEFAULT_BOOK_SORT, type PageRequest, type SearchPage } from "../../domain/book/search.js";
import { isTemplateSearch } from "../../domain/book/search-expression.js";
import { sortTerms, type SortTerm } from "../../domain/book/sort.js";
import {
  templateSearchRefused,
  unknownSortField,
  unparsedSearch,
  type ContentServerError,
} from "../../domain/content-server/content-server-error.js";
import { hasNamedSearch, unknownNamedSearch, type UnknownNamedSearch } from "../../domain/library/named-searches.js";
import type { JsonObject } from "../../domain/kernel/json.js";
import { err, ok, type Result } from "../../domain/kernel/result.js";
import { datatypeReader, type ReadDatatype } from "./datatype.js";
import { namedSearchesOver } from "./named-searches.js";
import { reasonOf, serverError, type Answer, type Outcome, type Transport } from "./http/transport.js";

/** A 200's JSON and its headers. */
export interface JsonAnswer {
  json: unknown;
  headers: Headers;
}

/** Why Calibre did not count an expression. */
export interface RefusedCount {
  error: ContentServerError;
  /** Calibre's own words, which it gives from 9.22 on; the `reason` of an older one's `error` is this server's. */
  calibreReason?: string;
}

/** The reads every capability builder of the adapter takes, over one transport. */
export interface AdapterReads {
  /** A GET read; `retry5xx: false` hands a 5xx back as an answer, for the caller to classify. */
  get: (target: string, retry5xx?: boolean) => Promise<Outcome>;
  getJson: (target: string) => Promise<Result<JsonAnswer, ContentServerError>>;
  /**
   * A Library's `/interface-data/init` document (field metadata, Virtual libraries), without a page of
   * Books. Calls made while one is on its way share its request (#498); nothing is kept after it answers.
   */
  initDocument: (libraryId: string) => Promise<Result<JsonAnswer, ContentServerError>>;
  /** The names of a Library's Saved searches and Virtual libraries, as the port gives them. */
  namedSearches: ContentServer["namedSearches"];
  jsonOf: (answer: Answer) => Result<JsonAnswer, ContentServerError>;
  /** A 200 whose body does not have the shape this adapter reads. */
  unreadable: () => Result<never, ContentServerError>;
  invalidQuery: (query: string, reason: string) => Result<never, ContentServerError>;
  /** The datatype reader of one Library, naming a custom column of an unknown datatype once (#430). */
  readDatatypeIn: (libraryId: string) => ReadDatatype;
  search: ContentServer["search"];
  /** A count of the Books of `query` alone, for a request Calibre refused with it and gave no reason. */
  countAlone: (libraryId: string, query: string) => Promise<Result<SearchPage, RefusedCount>>;
}

/** The end of Calibre's 404 text for a Sort that names a Field it cannot sort by. */
const UNKNOWN_SORT_FIELD = "is not a valid sort field";

/** The shared reads over `transport`, reporting unknown datatypes to `log`. */
export function adapterReadsOver(transport: Transport, log: Pick<ServerLog, "unknownDatatype">): AdapterReads {
  const base = transport.url;
  const unreadable = (): Result<never, ContentServerError> =>
    err({ code: "bad_response", retryable: false, url: base, status: 200 });
  const get = (target: string, retry5xx = true): Promise<Outcome> =>
    transport.read({ method: "GET", target }, retry5xx);
  const invalidQuery = (query: string, reason: string): Result<never, ContentServerError> =>
    err({ code: "invalid_query", retryable: false, url: base, query, reason });

  function jsonOf({ status, headers, text }: Answer): Result<JsonAnswer, ContentServerError> {
    const bad = err<ContentServerError>({ code: "bad_response", retryable: false, url: base, status });
    if (status !== 200) return bad;
    try {
      const json: unknown = JSON.parse(text);
      return ok({ json, headers });
    } catch {
      return bad;
    }
  }

  async function getJson(target: string): Promise<Result<JsonAnswer, ContentServerError>> {
    const outcome = await get(target);
    return outcome.ok ? jsonOf(outcome.value) : outcome;
  }

  const initRequests = new Map<string, Promise<Result<JsonAnswer, ContentServerError>>>();
  function initDocument(libraryId: string): Promise<Result<JsonAnswer, ContentServerError>> {
    const onItsWay = initRequests.get(libraryId);
    if (onItsWay) return onItsWay;
    // num=0: without the first page of Books Calibre adds otherwise (#399)
    const target = `/interface-data/init?library_id=${encodeURIComponent(libraryId)}&num=0`;
    const request = getJson(target).finally(() => initRequests.delete(libraryId));
    initRequests.set(libraryId, request);
    return request;
  }

  const namedSearches = namedSearchesOver(getJson, initDocument);

  /** The names are read only for an expression that uses one, and only now that Calibre refused it (#498). */
  const unknownNameIn = async (libraryId: string, query: string): Promise<UnknownNamedSearch | undefined> =>
    hasNamedSearch(query) ? unknownNamedSearch(query, await namedSearches(libraryId)) : undefined;

  /**
   * A 5xx to a non-empty expression: if the same Library answers the empty expression, the
   * expression is what Calibre could not parse, for an unknown name in it when there is one (#498);
   * otherwise the Content Server is in trouble.
   */
  async function classifyFailedSearch(libraryId: string, query: string, answer: Answer): Promise<Outcome> {
    const probe = await get(searchTarget(libraryId, "", { offset: 0, limit: 0 }));
    if (!probe.ok) return probe;
    if (probe.value.status !== 200) return err(serverError(base, answer.status));
    return err(
      unparsedSearch(base, query, { status: answer.status, unknownName: await unknownNameIn(libraryId, query) }),
    );
  }

  /** A 400 to an expression (#1020): an unknown name in it when there is one, otherwise Calibre's reason. */
  async function refusedWithReason(
    libraryId: string,
    query: string,
    reason: string,
  ): Promise<Result<never, ContentServerError>> {
    const unknownName = await unknownNameIn(libraryId, query);
    return err({
      code: "invalid_query",
      retryable: false,
      url: base,
      query,
      reason,
      ...(unknownName && { unknownName }),
    });
  }

  /** Calibre's answer to a search, a 5xx to an expression already looked into. */
  async function askSearch(libraryId: string, query: string, page: PageRequest): Promise<Outcome> {
    // Before Calibre 9.2.1 a template runs inside Calibre and can be python: code, so none is sent
    // on any version; this is where every search leaves, a hand-made cursor's included.
    if (isTemplateSearch(query)) return err(templateSearchRefused(base, query));
    // Only the empty expression keeps 5xx retries: there is nothing in it for the model to fix.
    const first = await get(searchTarget(libraryId, query, page), query === "");
    return first.ok && first.value.status >= 500 ? classifyFailedSearch(libraryId, query, first.value) : first;
  }

  /** What an answer of {@link askSearch} says: the page, or why there is none. */
  async function searchPageOf(
    libraryId: string,
    { query, page }: { query: string; page: PageRequest },
    outcome: Outcome,
  ): Promise<Result<SearchPage, ContentServerError>> {
    if (!outcome.ok) return outcome;
    // Calibre up to 9.21 answers 400 only to a template, which askSearch stops when it is written in
    // the expression; one Calibre finds elsewhere ends here. From 9.22 on so does all it cannot parse.
    if (outcome.value.status === 400) {
      return refusedWithReason(libraryId, query, reasonOf(outcome.value.text));
    }
    // Calibre answers 404 `"<sort> is not a valid sort field"` to a Field it cannot sort by (#392).
    if (outcome.value.status === 404 && outcome.value.text.trim().endsWith(UNKNOWN_SORT_FIELD)) {
      return err(unknownSortField(base, query, page.sort ?? DEFAULT_BOOK_SORT));
    }
    const res = jsonOf(outcome.value);
    if (!res.ok) return res;
    const parsed = parseSearchPage(res.value.json);
    return parsed ? ok(parsed) : unreadable();
  }

  const search: ContentServer["search"] = async (libraryId, query, page) =>
    searchPageOf(libraryId, { query, page }, await askSearch(libraryId, query, page));

  async function countAlone(libraryId: string, query: string): Promise<Result<SearchPage, RefusedCount>> {
    const page = { offset: 0, limit: 0 };
    const outcome = await askSearch(libraryId, query, page);
    const counted = await searchPageOf(libraryId, { query, page }, outcome);
    if (counted.ok) return counted;
    const calibreReason = outcome.ok && outcome.value.status === 400 ? reasonOf(outcome.value.text) : "";
    return err({ error: counted.error, ...(calibreReason !== "" && { calibreReason }) });
  }

  const readDatatypeIn = datatypeReader((event) => log.unknownDatatype(event));
  return {
    get,
    getJson,
    initDocument,
    namedSearches,
    jsonOf,
    unreadable,
    invalidQuery,
    readDatatypeIn,
    search,
    countAlone,
  };
}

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
function searchTarget(libraryId: string, query: string, page: PageRequest): string {
  const params = [
    ...(query === "" ? [] : [`query=${encodeURIComponent(query)}`]),
    `num=${page.limit}`,
    ...(page.offset > 0 ? [`offset=${page.offset}`] : []),
    ...calibreSort(sortTerms(page.sort ?? DEFAULT_BOOK_SORT)),
  ];
  return `/ajax/search/${encodeURIComponent(libraryId)}?${params.join("&")}`;
}

const isRecord = (value: unknown): value is JsonObject =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const isCount = (value: unknown): value is number => typeof value === "number" && Number.isInteger(value) && value >= 0;

function parseSearchPage(json: unknown): SearchPage | undefined {
  if (!isRecord(json)) return undefined;
  const total = json["total_num"];
  const ids = json["book_ids"];
  if (!isCount(total) || !Array.isArray(ids) || !ids.every(isCount)) return undefined;
  return { total, bookIds: ids };
}

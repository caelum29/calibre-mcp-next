// The Content Server over Node fetch (ADR-0002): every Calibre call goes through here. Owns the
// failure policy for the whole server: a timeout on every request, retries only for idempotent
// GETs and only on timeouts, connection errors and 5xx (with jitter, inside a total deadline), and
// the login of ADR-0007. Retries live here and nowhere above. One exception: a 5xx to a search with
// a non-empty expression is not retried but probed once with the empty expression, because Calibre
// answers 500 to an expression it cannot parse. Expected failures are returned as ContentServerError
// values (ADR-0016). Every retry and give-up is reported to the Server log (ADR-0020).
import { setTimeout as sleep } from "node:timers/promises";
import type { ContentServer, ContentServerSettings } from "../../app/ports/content-server.js";
import type { ServerLog } from "../../app/ports/log.js";
import type { BookSummary } from "../../domain/book/book.js";
import { parseBookJson } from "./book-json.js";
import { parseFtsMatches, parseFtsSnippets } from "./fts-json.js";
import { parseServerHeader } from "../../domain/content-server/calibre-version.js";
import type { ContentServerError } from "../../domain/content-server/content-server-error.js";
import { retryTarget, type ContentServerRetry } from "../../domain/content-server/content-server-retry.js";
import type { JsonObject } from "../../domain/kernel/json.js";
import type { AuthScheme, Library, LibraryInfo } from "../../domain/library/library.js";
import { err, ok, type Result } from "../../domain/kernel/result.js";
import type { PageRequest, SearchPage } from "../../domain/book/search.js";
import { basicHeader, createDigestSession, parseChallenge, type Credentials, type DigestSession } from "./http-auth.js";

interface Answer {
  status: number;
  headers: Headers;
  bytes: Uint8Array;
  /** The body as UTF-8, decoded on first use: a Format file is never read as text. */
  readonly text: string;
}

function answerOf(status: number, headers: Headers, bytes: Uint8Array): Answer {
  let text: string | undefined;
  return {
    status,
    headers,
    bytes,
    get text() {
      text ??= new TextDecoder().decode(bytes);
      return text;
    },
  };
}

type Outcome = Result<Answer, ContentServerError>;

/** How much of Calibre's explanation of a bad search expression reaches the model. */
const MAX_REASON_CHARS = 300;

/** Calibre's own refusal of a query, shortened for the model. */
const reasonOf = (body: string): string => body.trim().slice(0, MAX_REASON_CHARS);

/** Why a search failed with a 5xx while the Library itself answers: Calibre 9.19 gives no body. */
const unparsedReason = (status: number): string =>
  `it answered HTTP ${status} with no reason, as it does for an expression it cannot parse; an unclosed parenthesis is the usual cause`;

const isRecord = (value: unknown): value is JsonObject =>
  typeof value === "object" && value !== null && !Array.isArray(value);

function credentialsOf(settings: ContentServerSettings): Credentials | undefined {
  const { username, password } = settings;
  return username && password ? { username, password } : undefined;
}

/** The Server log events this adapter writes. */
export type RetryLog = Pick<ServerLog, "contentServerRetry" | "contentServerGaveUp">;

// For callers that read no log; the composition root always passes the real one.
const NO_RETRY_LOG: RetryLog = { contentServerRetry: () => undefined, contentServerGaveUp: () => undefined };

/**
 * Where a request's timeout comes from: a signal that aborts with a `TimeoutError` after `ms`.
 * Tests pass a source they fire by hand, so no test races the real clock (#103).
 */
export type TimeoutSignal = (ms: number) => AbortSignal;

const realTimeout: TimeoutSignal = (ms) => AbortSignal.timeout(ms);

/** The ContentServer port over HTTP, reporting retries and give-ups to `log`. */
export function createContentServer(
  settings: ContentServerSettings,
  log: RetryLog = NO_RETRY_LOG,
  timeoutSignal: TimeoutSignal = realTimeout,
): ContentServer {
  const base = settings.serverUrl.replace(/\/+$/, "");
  const credentials = credentialsOf(settings);
  let scheme: AuthScheme = "none";
  /** A 200 whose body does not have the shape this adapter reads. */
  const unreadable = () => err<ContentServerError>({ code: "bad_response", retryable: false, url: base, status: 200 });
  let digest: DigestSession | undefined;

  const authHeader = (target: string): string | undefined => {
    if (!credentials) return undefined;
    if (scheme === "basic") return basicHeader(credentials);
    return scheme === "digest" ? digest?.header(credentials, "GET", target) : undefined;
  };

  /** One HTTP round trip; connection problems and timeouts become failed Results. */
  async function roundTrip(target: string, authorization: string | undefined, timeoutMs: number): Promise<Outcome> {
    try {
      const res = await fetch(`${base}${target}`, {
        headers: authorization ? { authorization } : {},
        signal: timeoutSignal(timeoutMs),
        redirect: "manual",
      });
      return ok(answerOf(res.status, res.headers, new Uint8Array(await res.arrayBuffer())));
    } catch (error) {
      const timedOut = error instanceof Error && error.name === "TimeoutError";
      return err(
        timedOut
          ? { code: "timeout", retryable: true, url: base, attempts: 1 }
          : { code: "unreachable", retryable: true, url: base },
      );
    }
  }

  /** A round trip plus the login dance: answer a 401 challenge once, remember what worked. */
  async function withLogin(target: string, timeoutMs: number): Promise<Outcome> {
    const sent = authHeader(target);
    const first = await roundTrip(target, sent, timeoutMs);
    if (!first.ok || first.value.status !== 401) return first;
    if (!credentials) return err({ code: "login_required", retryable: false, url: base });
    const challenge = parseChallenge(first.value.headers.get("www-authenticate"));
    const refused = err<ContentServerError>({
      code: "login_refused",
      retryable: false,
      url: base,
      username: credentials.username,
    });
    if (!challenge || (sent !== undefined && !(challenge.scheme === "digest" && challenge.stale))) return refused;
    scheme = challenge.scheme;
    if (challenge.scheme === "digest") digest = createDigestSession(challenge);
    const second = await roundTrip(target, authHeader(target), timeoutMs);
    return second.ok && second.value.status === 401 ? refused : second;
  }

  /**
   * GET with retries on timeout, connection error and 5xx only, inside the total deadline.
   * `retry5xx: false` hands a 5xx back as an answer, for the caller to classify.
   */
  async function get(target: string, retry5xx = true): Promise<Outcome> {
    const started = Date.now();
    for (let attempt = 1; ; attempt += 1) {
      const remaining = settings.totalDeadlineMs - (Date.now() - started);
      const outcome = await withLogin(target, Math.max(1, Math.min(settings.requestTimeoutMs, remaining)));
      const failure = !outcome.ok
        ? outcome.error
        : outcome.value.status >= 500 && retry5xx
          ? serverError(outcome.value)
          : undefined;
      // A success, a 4xx or a login problem is final: trying again cannot change it.
      if (!failure?.retryable) return outcome;
      const delay = settings.retryBaseDelayMs * 2 ** (attempt - 1) * (0.5 + Math.random());
      const spent = Date.now() - started;
      const event: ContentServerRetry = { attempt, retryable: failure.retryable, ...retryTarget(target) };
      if (failure.code === "server_error") event.httpStatus = failure.status;
      if (attempt > settings.maxRetries || spent + delay >= settings.totalDeadlineMs) {
        log.contentServerGaveUp(event);
        return err(failure.code === "timeout" ? { ...failure, attempts: attempt } : failure);
      }
      log.contentServerRetry(event);
      await sleep(delay);
    }
  }

  const serverError = (answer: Answer): ContentServerError => ({
    code: "server_error",
    retryable: true,
    url: base,
    status: answer.status,
  });

  /**
   * A 5xx to a non-empty expression: if the same Library answers the empty expression, the
   * expression is what Calibre could not parse; otherwise the Content Server is in trouble.
   */
  async function classifyFailedSearch(libraryId: string, query: string, answer: Answer): Promise<Outcome> {
    const probe = await get(searchTarget(libraryId, "", { offset: 0, limit: 0 }));
    if (!probe.ok) return probe;
    if (probe.value.status !== 200) return err(serverError(answer));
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
      const info = parseLibraryInfo(res.value.json, res.value.headers, scheme);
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
    async search(libraryId, query, page) {
      // Only the empty expression keeps 5xx retries: there is nothing in it for the model to fix.
      const first = await get(searchTarget(libraryId, query, page), query === "");
      const outcome =
        first.ok && first.value.status >= 500 ? await classifyFailedSearch(libraryId, query, first.value) : first;
      if (!outcome.ok) return outcome;
      // Calibre 9.19 answers 400 only to a template expression, with its refusal as the body.
      if (outcome.value.status === 400) {
        return invalidQuery(query, reasonOf(outcome.value.text));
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
      const parsed = parseBookSummaries(res.value.json, ids);
      return parsed ? ok(parsed) : unreadable();
    },
    async book(libraryId, id) {
      const outcome = await get(`/ajax/book/${id}/${encodeURIComponent(libraryId)}`);
      if (!outcome.ok) return outcome;
      // Calibre answers 404 with this text for an id the Library does not have.
      if (outcome.value.status === 404 && outcome.value.text.startsWith("No book with id")) return ok(undefined);
      const res = jsonOf(outcome.value);
      if (!res.ok) return res;
      const parsed = parseBookJson(res.value.json, id);
      return parsed ? ok(parsed) : unreadable();
    },
    async ftsSearch(libraryId, query) {
      const res = await ftsGet(libraryId, query, "/fts/search");
      if (!res.ok) return res;
      const parsed = parseFtsMatches(res.value);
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

/** `/ajax/books` maps each id to its metadata, or to null when no Book has that id. */
function parseBookSummaries(json: unknown, ids: readonly number[]): BookSummary[] | undefined {
  if (!isRecord(json)) return undefined;
  const summaries: BookSummary[] = [];
  for (const id of ids) {
    const entry = json[String(id)];
    if (entry === undefined || entry === null) continue;
    if (!isRecord(entry)) return undefined;
    const { title, authors } = entry;
    if (typeof title !== "string" || !Array.isArray(authors) || !authors.every((a) => typeof a === "string")) {
      return undefined;
    }
    summaries.push({ id, title, authors });
  }
  return summaries;
}

/**
 * `/ajax/search/<library>?query=…&num=…&offset=…`. The expression is percent-encoded as it is,
 * never rewritten; an empty one and a zero offset are left out, as Calibre's own client does.
 */
function searchTarget(libraryId: string, query: string, page: PageRequest): string {
  const params = [
    ...(query === "" ? [] : [`query=${encodeURIComponent(query)}`]),
    `num=${page.limit}`,
    ...(page.offset > 0 ? [`offset=${page.offset}`] : []),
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

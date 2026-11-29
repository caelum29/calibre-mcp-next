// The one Content Server transport (ADR-0025): sends a method and an optional body, and owns the
// login state and scheme, the 401 challenge, the deadline, the retries of reads and the one attempt
// of a write. Private to the content-server adapter group; one instance per process, so every port
// over it shares one login.
import { setTimeout as sleep } from "node:timers/promises";
import type { ContentServerSettings } from "../../../app/ports/content-server.js";
import type { ServerLog } from "../../../app/ports/log.js";
import type { ContentServerError } from "../../../domain/content-server/content-server-error.js";
import { retryTarget, type ContentServerRetry } from "../../../domain/content-server/content-server-retry.js";
import type { JsonValue } from "../../../domain/kernel/json.js";
import { err, ok, type Result } from "../../../domain/kernel/result.js";
import type { AuthScheme } from "../../../domain/library/library.js";
import {
  basicHeader,
  createDigestSession,
  parseChallenge,
  type Credentials,
  type DigestSession,
} from "../http-auth.js";

/** A request body: JSON for the `/cdb` commands, bytes for a Format file. */
export type RequestBody = { json: JsonValue } | { bytes: Uint8Array<ArrayBuffer> };

/** One request to the Content Server: the target is the path plus its query string. */
export interface TransportRequest {
  method: "GET" | "POST";
  target: string;
  body?: RequestBody;
}

/** What the Content Server answered. */
export interface Answer {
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

/** An answer of any status, or the failure that kept one from coming. */
export type Outcome = Result<Answer, ContentServerError>;

/** A request that went out and got no answer: it timed out, or its connection dropped. */
interface NoAnswer {
  code: "no_answer";
  timedOut: boolean;
}

/** One round trip, before the read or the write decides what a missing answer means. */
type Attempt = Result<Answer, ContentServerError | NoAnswer>;

// Connection errors where the request never left this machine: no write can have been applied.
const NOT_SENT = new Set(["ECONNREFUSED", "ENOTFOUND", "EAI_AGAIN", "EHOSTUNREACH", "ENETUNREACH"]);

/** The system error code behind a failed fetch, as undici nests it in `cause`. */
function causeCode(error: unknown): string | undefined {
  const cause: unknown = error instanceof Error ? error.cause : undefined;
  return typeof cause === "object" && cause !== null && "code" in cause && typeof cause.code === "string"
    ? cause.code
    : undefined;
}

/** How much of Calibre's own explanation of a refusal reaches the model. */
const MAX_REASON_CHARS = 300;

/** Calibre's own refusal text, shortened for the model. */
export const reasonOf = (body: string): string => body.trim().slice(0, MAX_REASON_CHARS);

// Calibre's 403 to every route from an address it bans after repeated login failures (`ban_for`).
const BANNED = /too many login attempts/i;

/** The Server log events the transport writes. */
export type RetryLog = Pick<ServerLog, "contentServerRetry" | "contentServerGaveUp">;

/**
 * Where a request's timeout comes from: a signal that aborts with a `TimeoutError` after `ms`.
 * Tests pass a source they fire by hand, so no test races the real clock (#103).
 */
export type TimeoutSignal = (ms: number) => AbortSignal;

/** The transport every Content Server port of this process sends through. */
export interface Transport {
  /** The base URL failures name. */
  readonly url: string;
  /** The login scheme that worked; `none` until a challenge was answered. */
  authScheme(): AuthScheme;
  /**
   * A read, retried on timeout, connection error and 5xx inside the total deadline.
   * `retry5xx: false` hands a 5xx back as an answer, for the caller to classify.
   */
  read(request: TransportRequest, retry5xx?: boolean): Promise<Outcome>;
  /**
   * A write: one attempt within the route's `timeoutMs`, never retried and given no cancel signal,
   * because it may already be a Committed write. A 2xx or an unclassified 4xx comes back as an
   * answer; 403, 413, 5xx and a missing answer become failures with their codes.
   */
  write(request: TransportRequest, timeoutMs: number): Promise<Outcome>;
}

/** The transport over Node fetch, reporting retries and give-ups to `log`. */
export function createTransport(
  settings: ContentServerSettings,
  log: RetryLog,
  timeoutSignal: TimeoutSignal,
): Transport {
  const url = settings.serverUrl.replace(/\/+$/, "");
  const credentials = credentialsOf(settings);
  let scheme: AuthScheme = "none";
  let digest: DigestSession | undefined;

  const authHeader = ({ method, target }: TransportRequest): string | undefined => {
    if (!credentials) return undefined;
    if (scheme === "basic") return basicHeader(credentials);
    return scheme === "digest" ? digest?.header(credentials, method, target) : undefined;
  };

  /** One HTTP round trip; connection problems and timeouts become failed Results. */
  async function roundTrip(
    request: TransportRequest,
    authorization: string | undefined,
    timeoutMs: number,
  ): Promise<Attempt> {
    const headers = new Headers();
    if (authorization) headers.set("authorization", authorization);
    const init: RequestInit = { method: request.method, headers, signal: timeoutSignal(timeoutMs), redirect: "manual" };
    if (request.body && "json" in request.body) {
      headers.set("content-type", "application/json");
      init.body = JSON.stringify(request.body.json);
    } else if (request.body) {
      headers.set("content-type", "application/octet-stream");
      init.body = request.body.bytes;
    }
    try {
      const res = await fetch(`${url}${request.target}`, init);
      return ok(answerOf(res.status, res.headers, new Uint8Array(await res.arrayBuffer())));
    } catch (error) {
      const timedOut = error instanceof Error && error.name === "TimeoutError";
      if (!timedOut && NOT_SENT.has(causeCode(error) ?? "")) return err({ code: "unreachable", retryable: true, url });
      return err({ code: "no_answer", timedOut });
    }
  }

  /** A round trip with its login: a ban is a refused login, for a read and a write alike. */
  async function withLogin(request: TransportRequest, timeoutMs: number): Promise<Attempt> {
    const attempt = await loginDance(request, timeoutMs);
    if (!attempt.ok || attempt.value.status !== 403 || !BANNED.test(attempt.value.text)) return attempt;
    return err({ code: "login_refused", retryable: false, url, username: credentials?.username ?? "", banned: true });
  }

  /** A round trip plus the login dance: answer a 401 challenge once, remember what worked. */
  async function loginDance(request: TransportRequest, timeoutMs: number): Promise<Attempt> {
    // Built once per round trip: a digest header counts its nonce's uses.
    const sent = authHeader(request);
    const first = await roundTrip(request, sent, timeoutMs);
    if (!first.ok || first.value.status !== 401) return first;
    if (!credentials) return err({ code: "login_required", retryable: false, url });
    const challenge = parseChallenge(first.value.headers.get("www-authenticate"));
    const refused = err<ContentServerError | NoAnswer>({
      code: "login_refused",
      retryable: false,
      url,
      username: credentials.username,
    });
    // A header that was sent and refused is a wrong login, unless the digest nonce merely went stale.
    if (!challenge || (sent !== undefined && !(challenge.scheme === "digest" && challenge.stale))) return refused;
    scheme = challenge.scheme;
    if (challenge.scheme === "digest") digest = createDigestSession(challenge);
    const second = await roundTrip(request, authHeader(request), timeoutMs);
    return second.ok && second.value.status === 401 ? refused : second;
  }

  async function read(request: TransportRequest, retry5xx = true): Promise<Outcome> {
    const started = Date.now();
    for (let attempt = 1; ; attempt += 1) {
      const remaining = settings.totalDeadlineMs - (Date.now() - started);
      const timeoutMs = Math.max(1, Math.min(settings.requestTimeoutMs, remaining));
      const outcome = readOutcome(await withLogin(request, timeoutMs));
      const failure = !outcome.ok
        ? outcome.error
        : outcome.value.status >= 500 && retry5xx
          ? serverError(url, outcome.value.status)
          : undefined;
      // A success, a 4xx or a login problem is final: trying again cannot change it.
      if (!failure?.retryable) return outcome;
      const delay = settings.retryBaseDelayMs * 2 ** (attempt - 1) * (0.5 + Math.random());
      const spent = Date.now() - started;
      const event: ContentServerRetry = { attempt, retryable: failure.retryable, ...retryTarget(request.target) };
      if (failure.code === "server_error") event.httpStatus = failure.status;
      if (attempt > settings.maxRetries || spent + delay >= settings.totalDeadlineMs) {
        log.contentServerGaveUp(event);
        return err(failure.code === "timeout" ? { ...failure, attempts: attempt } : failure);
      }
      log.contentServerRetry(event);
      await sleep(delay);
    }
  }

  /** A missing answer to a read: a timeout, or a connection that failed. Both are retryable. */
  function readOutcome(attempt: Attempt): Outcome {
    if (attempt.ok) return attempt;
    const { error } = attempt;
    if (error.code !== "no_answer") return err(error);
    return err(
      error.timedOut
        ? { code: "timeout", retryable: true, url, attempts: 1 }
        : { code: "unreachable", retryable: true, url },
    );
  }

  async function write(request: TransportRequest, timeoutMs: number): Promise<Outcome> {
    const attempt = await withLogin(request, timeoutMs);
    if (attempt.ok) return writeOutcome(url, attempt.value);
    const { error } = attempt;
    // Sent and unanswered: Calibre may have applied it, so it is an Unconfirmed write, never retried.
    return err(error.code === "no_answer" ? { code: "write_unconfirmed", retryable: false, url } : error);
  }

  return { url, authScheme: () => scheme, read, write };
}

/** What Calibre's answer to a write means: refused before it was applied, unconfirmed, or the answer. */
function writeOutcome(url: string, answer: Answer): Outcome {
  const { status } = answer;
  if (status === 403) return err({ code: "write_access_denied", retryable: false, url, reason: reasonOf(answer.text) });
  if (status === 413) return err({ code: "upload_too_large", retryable: false, url, reason: reasonOf(answer.text) });
  // Calibre can fail after applying part of a write (delete-books answers 500 when the trash fails).
  if (status >= 500) return err({ code: "write_unconfirmed", retryable: false, url, status });
  return ok(answer);
}

/** A 5xx from the Content Server, retryable. */
export const serverError = (url: string, status: number): ContentServerError => ({
  code: "server_error",
  retryable: true,
  url,
  status,
});

function credentialsOf(settings: ContentServerSettings): Credentials | undefined {
  const { username, password } = settings;
  return username && password ? { username, password } : undefined;
}

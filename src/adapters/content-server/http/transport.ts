// The one Content Server transport (ADR-0025): sends a method and an optional body, and owns the
// login state and scheme, the 401 challenge, the deadline and the retries of reads. Private to the
// content-server adapter group; one instance per process, so every port over it shares one login.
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
  /** A write: one attempt within the route's `timeoutMs`, never retried, no cancel signal. */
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
  ): Promise<Outcome> {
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
      return err(
        timedOut
          ? { code: "timeout", retryable: true, url, attempts: 1 }
          : { code: "unreachable", retryable: true, url },
      );
    }
  }

  /** A round trip plus the login dance: answer a 401 challenge once, remember what worked. */
  async function withLogin(request: TransportRequest, timeoutMs: number): Promise<Outcome> {
    // Built once per round trip: a digest header counts its nonce's uses.
    const sent = authHeader(request);
    const first = await roundTrip(request, sent, timeoutMs);
    if (!first.ok || first.value.status !== 401) return first;
    if (!credentials) return err({ code: "login_required", retryable: false, url });
    const challenge = parseChallenge(first.value.headers.get("www-authenticate"));
    const refused = err<ContentServerError>({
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
      const outcome = await withLogin(request, Math.max(1, Math.min(settings.requestTimeoutMs, remaining)));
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

  const write = (request: TransportRequest): Promise<Outcome> =>
    Promise.reject(new Error(`not implemented: ${url}${request.target} (#191)`));

  return { url, authScheme: () => scheme, read, write };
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

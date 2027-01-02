// The one Content Server transport (ADR-0025): sends a method and a body, and owns the login, the 401
// challenge, the deadline, the retries of a read and a download, and a write's single attempt. Private to content-server/;
// one instance per process, so every port over it shares one login.
import type { ContentServerSettings, DownloadLimits } from "../../../app/ports/content-server.js";
import type { ServerLog } from "../../../app/ports/log.js";
import type { ContentServerError } from "../../../domain/content-server/content-server-error.js";
import { retryTarget, type ContentServerRetry } from "../../../domain/content-server/content-server-retry.js";
import type { JsonValue } from "../../../domain/kernel/json.js";
import { err, ok, type Result } from "../../../domain/kernel/result.js";
import type { AuthScheme } from "../../../domain/library/library.js";
import type { Clock } from "./clock.js";
import { downloadLimit, wholeRequest, type RequestLimit } from "./request-limit.js";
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
  /** The `Range` header of a byte-range GET (#712), such as `bytes=0-1023`. */
  range?: string;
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
  /** Its bytes were still coming when its time ran out: only a download. */
  stillReceiving: boolean;
}

/** How the attempts of a read follow each other. */
interface Attempts {
  /** When they end together, by the clock. */
  endsAt: number;
  retry5xx: boolean;
  /** Called per attempt: gives the limit of each round trip in it, of which a login makes two. */
  limitsOfAttempt: () => () => RequestLimit;
  /** A cancelled call starts no other attempt and logs nothing. */
  signal?: AbortSignal | undefined;
}

/** One round trip, before the read or the write decides what a missing answer means. */
type Reply = Result<Answer, ContentServerError | NoAnswer>;

// Connection errors where the request never left this machine: no write can have been applied.
const NOT_SENT: ReadonlySet<unknown> = new Set([
  "ECONNREFUSED",
  "ENOTFOUND",
  "EAI_AGAIN",
  "EHOSTUNREACH",
  "ENETUNREACH",
]);

/** Whether a failed fetch never sent its request, by the system error code undici nests in `cause`. */
function neverSent(error: unknown): boolean {
  const cause: unknown = error instanceof Error ? error.cause : undefined;
  return cause instanceof Error && "code" in cause && NOT_SENT.has(cause.code);
}

/** How much of Calibre's own explanation of a refusal reaches the model. */
const MAX_REASON_CHARS = 300;

/** Calibre's own refusal text, shortened for the model. */
export const reasonOf = (body: string): string => body.trim().slice(0, MAX_REASON_CHARS);

// Calibre's 403 to every route from an address it bans after repeated login failures (`ban_for`).
const BANNED = /too many login attempts/i;

/** The Server log events the transport writes. */
export type RetryLog = Pick<ServerLog, "contentServerRetry" | "contentServerGaveUp">;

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
   * A file, retried as a read is, each attempt for as long as bytes keep coming, and all of them until
   * `limits.endsAt` (ADR-0063). Once `limits.signal` has aborted, the outcome says nothing: the caller reads the signal.
   */
  download(request: TransportRequest, limits: DownloadLimits): Promise<Outcome>;
  /**
   * A write: one attempt within the route's `timeoutMs`, never retried and given no cancel signal,
   * because it may already be a Committed write. 403, 413, 5xx and a missing answer become failures
   * with their codes; any other status comes back as the answer. Only a 2xx answer is a Committed
   * write: the route maps the rest (a 404 for a missing Book) to its own code.
   */
  write(request: TransportRequest, timeoutMs: number): Promise<Outcome>;
}

/** The transport over Node fetch, reporting retries and give-ups to `log`, timed by `clock`. */
export function createTransport(settings: ContentServerSettings, log: RetryLog, clock: Clock): Transport {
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
    limit: RequestLimit,
  ): Promise<Reply> {
    const headers = new Headers();
    if (authorization) headers.set("authorization", authorization);
    if (request.range !== undefined) headers.set("range", request.range);
    const init: RequestInit = { method: request.method, headers, signal: limit.signal, redirect: "manual" };
    if (request.body && "json" in request.body) {
      headers.set("content-type", "application/json");
      init.body = JSON.stringify(request.body.json);
    } else if (request.body) {
      headers.set("content-type", "application/octet-stream");
      init.body = request.body.bytes;
    }
    try {
      const res = await fetch(`${url}${request.target}`, init);
      return ok(answerOf(res.status, res.headers, await limit.readBody(res)));
    } catch (error) {
      const timedOut = error instanceof Error && error.name === "TimeoutError";
      if (!timedOut && neverSent(error)) return err({ code: "unreachable", retryable: true, url });
      return err({ code: "no_answer", timedOut, stillReceiving: limit.cutWhileReceiving() });
    }
  }

  /** A round trip with its login: a ban is a refused login, for a read and a write alike. */
  async function send(request: TransportRequest, limit: () => RequestLimit): Promise<Reply> {
    const reply = await withLogin(request, limit);
    if (!reply.ok || reply.value.status !== 403 || !BANNED.test(reply.value.text)) return reply;
    return err({ code: "login_refused", retryable: false, url, username: credentials?.username ?? "", banned: true });
  }

  /** A round trip plus the login dance: answer a 401 challenge once, remember what worked. */
  async function withLogin(request: TransportRequest, limit: () => RequestLimit): Promise<Reply> {
    // Built once per round trip: a digest header counts its nonce's uses.
    const sent = authHeader(request);
    const first = await roundTrip(request, sent, limit());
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
    const second = await roundTrip(request, authHeader(request), limit());
    return second.ok && second.value.status === 401 ? refused : second;
  }

  function read(request: TransportRequest, retry5xx = true): Promise<Outcome> {
    const endsAt = clock.now() + settings.totalDeadlineMs;
    const limitsOfAttempt = () => {
      const timeoutMs = Math.max(1, Math.min(settings.requestTimeoutMs, endsAt - clock.now()));
      return () => wholeRequest(clock.timeout(timeoutMs));
    };
    return attempts(request, { endsAt, retry5xx, limitsOfAttempt });
  }

  function download(request: TransportRequest, { endsAt, signal }: DownloadLimits): Promise<Outcome> {
    const limitsOfAttempt = () => () => downloadLimit(clock, { stallMs: settings.requestTimeoutMs, endsAt, signal });
    return attempts(request, { endsAt: endsAt ?? Number.POSITIVE_INFINITY, retry5xx: true, limitsOfAttempt, signal });
  }

  async function attempts(
    request: TransportRequest,
    { endsAt, retry5xx, limitsOfAttempt, signal }: Attempts,
  ): Promise<Outcome> {
    for (let attempt = 1; ; attempt += 1) {
      const outcome = readOutcome(await send(request, limitsOfAttempt()));
      const failure = !outcome.ok
        ? outcome.error
        : outcome.value.status >= 500 && retry5xx
          ? serverError(url, outcome.value.status)
          : undefined;
      // A success, a 4xx or a login problem is final: trying again cannot change it.
      if (!failure?.retryable || signal?.aborted) return outcome;
      const delay = settings.retryBaseDelayMs * 2 ** (attempt - 1) * (0.5 + clock.random());
      const event: ContentServerRetry = { attempt, retryable: failure.retryable, ...retryTarget(request.target) };
      if (failure.code === "server_error") event.httpStatus = failure.status;
      if (attempt > settings.maxRetries || clock.now() + delay >= endsAt) {
        log.contentServerGaveUp(event);
        return err(failure.code === "timeout" ? { ...failure, attempts: attempt } : failure);
      }
      await clock.sleep(delay, signal);
      // logged once the wait is over: a cancel during it starts no retry
      if (signal?.aborted) return outcome;
      log.contentServerRetry(event);
    }
  }

  /** A missing answer to a read: a timeout, or a connection that failed. Both are retryable. */
  function readOutcome(reply: Reply): Outcome {
    if (reply.ok) return reply;
    const { error } = reply;
    if (error.code !== "no_answer") return err(error);
    return err(
      error.timedOut
        ? { code: "timeout", retryable: true, url, attempts: 1, ...(error.stillReceiving && { stillReceiving: true }) }
        : { code: "unreachable", retryable: true, url },
    );
  }

  async function write(request: TransportRequest, timeoutMs: number): Promise<Outcome> {
    const reply = await send(request, () => wholeRequest(clock.timeout(timeoutMs)));
    if (reply.ok) return writeOutcome(url, reply.value);
    const { error } = reply;
    // Sent and unanswered: Calibre may have applied it, so it is an Unconfirmed write, never retried.
    return err(error.code === "no_answer" ? { code: "write_unconfirmed", retryable: false, url } : error);
  }

  return { url, authScheme: () => scheme, read, download, write };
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

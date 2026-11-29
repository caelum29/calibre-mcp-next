// The one Content Server transport (ADR-0025): sends a method and an optional body, and owns the
// login state and scheme, the 401 challenge, the deadline and the retries of reads. Private to the
// content-server adapter group; one instance per process, so every port over it shares one login.
import type { ContentServerSettings } from "../../../app/ports/content-server.js";
import type { ServerLog } from "../../../app/ports/log.js";
import type { ContentServerError } from "../../../domain/content-server/content-server-error.js";
import type { JsonValue } from "../../../domain/kernel/json.js";
import type { Result } from "../../../domain/kernel/result.js";
import type { AuthScheme } from "../../../domain/library/library.js";

/** A request body: JSON for the `/cdb` commands, bytes for a Format file. */
export type RequestBody = { json: JsonValue } | { bytes: Uint8Array };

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
}

/** The transport over Node fetch, reporting retries and give-ups to `log`. */
export function createTransport(
  _settings: ContentServerSettings,
  _log: RetryLog,
  _timeoutSignal: TimeoutSignal,
): Transport {
  throw new Error("not implemented (#189)");
}

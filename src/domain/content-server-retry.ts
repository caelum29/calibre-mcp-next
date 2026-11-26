// Content Server retries and give-ups as Server log events (ADR-0020 change 2): a flaky Calibre leaves
// a trace even when the call finally succeeds. The path is logged without its query string, because a
// search expression is model input and never reaches these lines.

/** One retry (or the give-up after the last attempt) of a Content Server request. */
export interface ContentServerRetry {
  /** The attempt that just failed, from 1. */
  attempt: number;
  /** Absent for a timeout or a connection error. */
  httpStatus?: number;
  retryable: boolean;
  /** The request path, without its query string. */
  path: string;
  /** Absent for a request that names no Library. */
  libraryId?: string;
}

/** Retries and give-ups this process has seen, and when the last one happened. */
// A type alias: it travels as structuredContent in calibre_status.
export type RetryCounts = {
  retries: number;
  gaveUps: number;
  /** ISO time of the last retry or give-up; absent before the first. */
  lastAt?: string;
};

// The Library sits in the path (`/ajax/search/<lib>`, `/ajax/book/<id>/<lib>`) or in `library_id=`.
const LIBRARY_IN_PATH = /^\/(?:ajax\/(?:search|books|categories)|ajax\/book\/\d+|get\/[^/]+\/\d+)\/([^/?]+)/;
const LIBRARY_PARAM = /[?&]library_id=([^&]+)/;

/** What a retry line says about a request target: its path without the query, and its Library ID. */
export function retryTarget(target: string): Pick<ContentServerRetry, "path" | "libraryId"> {
  const path = target.split("?", 1)[0] ?? target;
  const encoded = LIBRARY_IN_PATH.exec(target)?.[1] ?? LIBRARY_PARAM.exec(target)?.[1];
  return encoded === undefined ? { path } : { path, libraryId: decodeURIComponent(encoded) };
}

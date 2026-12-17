// How the adapter reads Calibre's answer to a byte-range GET of a Format (#712, ADR-0051): as recorded
// on Calibre 9.20, a 206 with `Content-Range: bytes <first>-<last>/<size>` and an `ETag`, or a 416 with
// `Content-Range: bytes */<size>` for a range that starts at or past the end.
import type { ContentServerError } from "../../domain/content-server/content-server-error.js";
import type { FormatRange, RangePastEnd } from "../../domain/book/format-range.js";
import { err, ok, type Result } from "../../domain/kernel/result.js";
import type { Answer } from "./http/transport.js";

const SENT_RANGE = /^bytes (\d+)-(\d+)\/(\d+)$/;
const UNSATISFIABLE = /^bytes \*\/(\d+)$/;

/** The `Range` header of `length` bytes from `start`. */
export const rangeHeader = (start: number, length: number): string => `bytes=${start}-${start + length - 1}`;

/**
 * The range Calibre sent, when it is the one asked for: it starts at `start`, holds the bytes its
 * `Content-Range` names and carries an `ETag`. Anything else, a 200 with the whole file included, is
 * a `bad_response`: a reader must never get bytes from another place, or of no known version.
 */
export function readRangeAnswer(
  url: string,
  start: number,
  answer: Answer,
): Result<FormatRange, ContentServerError | RangePastEnd> {
  const { status, headers, bytes } = answer;
  const contentRange = headers.get("content-range") ?? "";
  const bad = err<ContentServerError>({ code: "bad_response", retryable: false, url, status });
  if (status === 416) {
    const size = UNSATISFIABLE.exec(contentRange)?.[1];
    return size === undefined ? bad : err({ code: "invalid_position", totalSize: Number(size) });
  }
  const sent = SENT_RANGE.exec(contentRange);
  const version = headers.get("etag");
  if (status !== 206 || !sent || version === null) return bad;
  const [first, last, size] = [Number(sent[1]), Number(sent[2]), Number(sent[3])];
  if (first !== start || bytes.length !== last - first + 1) return bad;
  return ok({ bytes, totalSize: size, version });
}

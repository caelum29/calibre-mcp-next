// How the adapter reads Calibre's answer to a byte-range GET of a Format (#712, ADR-0051): as recorded
// on Calibre 9.20, a 206 with `Content-Range: bytes <first>-<last>/<size>` and an `ETag`, or a 416 with
// `Content-Range: bytes */<size>` for a range that starts at or past the end.
import type { ContentServerError } from "../../domain/content-server/content-server-error.js";
import type { ByteRange, FormatRange, RangePastEnd } from "../../domain/book/format-range.js";
import { err, ok, type Result } from "../../domain/kernel/result.js";
import type { Answer } from "./http/transport.js";

const SENT_RANGE = /^bytes (\d+)-(\d+)\/(\d+)$/;
const UNSATISFIABLE = /^bytes \*\/(\d+)$/;

/** The `Range` header of `length` bytes from `start`, both ends included as HTTP counts them. */
export const rangeHeader = ({ start, length }: ByteRange): string => `bytes=${start}-${start + length - 1}`;

/** The span a 206's `Content-Range` names: its first and last byte and the file's size. */
interface SentSpan {
  first: number;
  last: number;
  size: number;
}

/**
 * Whether Calibre sent the range asked for: from `start`, at least one byte and no longer than `length` (each chunk stays
 * bounded, ADR-0051), inside the file, and with every byte its `Content-Range` names.
 */
function isAskedFor({ first, last, size }: SentSpan, { start, length }: ByteRange, bytes: Uint8Array): boolean {
  const span = last - first + 1;
  return first === start && span >= 1 && span <= length && last < size && bytes.length === span;
}

/**
 * The range Calibre sent, when it is the one asked for and carries an `ETag`. Anything else, a 200
 * with the whole file included, is a `bad_response`: a reader must never get bytes from another place,
 * more than it asked for, or of no known version.
 */
export function readRangeAnswer(
  url: string,
  range: ByteRange,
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
  const span = { first: Number(sent[1]), last: Number(sent[2]), size: Number(sent[3]) };
  return isAskedFor(span, range, bytes) ? ok({ bytes, totalSize: span.size, version }) : bad;
}

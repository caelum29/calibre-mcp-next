// One recorded Content Server response, as stored under test/fixtures/content-server/ by
// `pnpm record:fixtures` (ADR-0015) and replayed by test/fakes/replay-server.ts.
// Shared by the recorder and the replay server so both agree on the file format.

export type Recording = RecordedResponse & (JsonBody | EncodedBody);

interface RecordedResponse {
  /** The request method; absent for a GET, so the read recordings keep their shape (ADR-0025). */
  method?: string;
  /** Request target exactly as sent: path plus query string. */
  target: string;
  /** The request body of a write: JSON as sent, a file only as its sha-256. Absent without a body. */
  request?: StoredRequestBody;
  status: number;
  /**
   * Lower-cased header names. `date` is not stored (noise in diffs) and neither is
   * `content-encoding` (the body is stored already decoded).
   */
  headers: Record<string, string>;
}

/** An `application/json` body, stored parsed so the file can be grepped, read and diffed by line. */
interface JsonBody {
  json: unknown;
  encoding?: never;
  body?: never;
}

interface EncodedBody {
  /** `base64` for binary bodies (covers), `utf8` for other text. */
  encoding: "utf8" | "base64";
  body: string;
}

/** A request body as the recorder sends it: JSON for the `/cdb` commands, bytes for a Format file. */
export type RequestBody = { json: unknown } | { bytes: Uint8Array };

/** A request body as a recording keeps it: JSON where a diff shows it, a file only as its hash. */
export type StoredRequestBody = { json: unknown } | { sha256: string };

/** The request a recording answers, apart from its target. A GET without a body has no hash. */
export interface RequestKey {
  method: string;
  bodyHash?: string | undefined;
}

/** Hex sha-256 of a body: of its canonical JSON (keys sorted), or of its bytes. */
export function bodyHash(_body: RequestBody | StoredRequestBody): string {
  throw new Error("not implemented");
}

/** File name (without extension) for a recording: readable, unique per target. */
export function recordingName(target: string, _request?: RequestKey): string {
  const slug = target
    .replace(/^\//, "")
    .replaceAll(/[^A-Za-z0-9]+/g, "-")
    .replaceAll(/^-+|-+$/g, "")
    .slice(0, 80);
  return `${slug}-${shortHash(target)}`;
}

/** 8 hex chars of FNV-1a, so two long targets with the same prefix never collide. */
function shortHash(text: string): string {
  let hash = 0x81_1c_9d_c5;
  for (const char of text) {
    hash = Math.imul(hash ^ (char.codePointAt(0) ?? 0), 0x01_00_01_93) >>> 0;
  }
  return hash.toString(16).padStart(8, "0");
}

/** True for content types whose body is text we can store readable and diff. */
export function isTextual(contentType: string | undefined): boolean {
  return contentType === undefined || /^(?:text\/|application\/(?:json|xml))/.test(contentType);
}

/**
 * Calibre reports where a Format file lives on disk (`format_metadata.path`). Recordings are
 * committed and the repository goes public ([ADR-0006]), so the machine-specific prefix of the
 * Test library path is replaced by a neutral one.
 */
export function scrubLocalPaths(text: string): string {
  return text.replaceAll(/\/[^"\s\\]*?\/assets\/test-library/g, "/test-library");
}

/** Build a {@link Recording} from raw response parts. Throws if a JSON response does not parse. */
export function toRecording(raw: {
  method?: string;
  target: string;
  requestBody?: RequestBody;
  status: number;
  headers: Record<string, string>;
  body: Uint8Array;
}): Recording {
  const { target, status, body } = raw;
  // fetch decodes the body, so the stored body is plain: keep `content-encoding` out of the headers.
  const { date: _date, "content-encoding": _encoding, ...headers } = raw.headers;
  const response = { target, status, headers };
  const contentType = headers["content-type"];
  if (!isTextual(contentType)) return { ...response, encoding: "base64", body: Buffer.from(body).toString("base64") };
  const text = scrubLocalPaths(new TextDecoder().decode(body));
  if (!contentType?.startsWith("application/json")) return { ...response, encoding: "utf8", body: text };
  const json: unknown = JSON.parse(text);
  return { ...response, json };
}

/** The body bytes a replay server sends. A JSON body is equivalent to Calibre's, not byte-equal. */
export function bodyBytes(recording: Recording): Buffer {
  if ("json" in recording) return Buffer.from(JSON.stringify(recording.json), "utf8");
  return Buffer.from(recording.body, recording.encoding);
}

// One recorded Content Server response, as stored under test/fixtures/content-server/ by
// `pnpm record:fixtures` (ADR-0015) and replayed by test/fakes/replay-server.ts.
// Shared by the recorder and the replay server so both agree on the file format.

export interface Recording {
  /** Request target exactly as sent: path plus query string. */
  target: string;
  status: number;
  /**
   * Lower-cased header names. `date` is not stored (noise in diffs) and neither is
   * `content-encoding` (the body is stored already decoded).
   */
  headers: Record<string, string>;
  /** `base64` for binary bodies (covers), `utf8` for the rest. */
  encoding: "utf8" | "base64";
  body: string;
}

/** File name (without extension) for a recording: readable, unique per target. */
export function recordingName(target: string): string {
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

/** Build a {@link Recording} from raw response parts. */
export function toRecording(raw: {
  target: string;
  status: number;
  headers: Record<string, string>;
  body: Uint8Array;
}): Recording {
  const { target, status, body } = raw;
  // fetch decodes the body, so the stored body is plain: keep `content-encoding` out of the headers.
  const { date: _date, "content-encoding": _encoding, ...kept } = raw.headers;
  const textual = isTextual(kept["content-type"]);
  return {
    target,
    status,
    headers: kept,
    encoding: textual ? "utf8" : "base64",
    body: textual ? scrubLocalPaths(new TextDecoder().decode(body)) : Buffer.from(body).toString("base64"),
  };
}

/** The body bytes a replay server sends. */
export function bodyBytes(recording: Recording): Buffer {
  return Buffer.from(recording.body, recording.encoding === "base64" ? "base64" : "utf8");
}

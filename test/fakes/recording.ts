// One recorded Content Server response, as stored under test/fixtures/content-server/ by
// `pnpm record:fixtures` (ADR-0015) and replayed by test/fakes/replay-server.ts.
// Shared by the recorder and the replay server so both agree on the file format.
import { createHash } from "node:crypto";
import { z } from "zod";

export type Recording = RecordedResponse & (JsonBody | EncodedBody);

/** The request a recording answers (ADR-0025). */
interface RecordedRequest {
  /** The request method; absent for a GET, so the read recordings keep their shape. */
  method?: string;
  /** Request target exactly as sent: path plus query string. */
  target: string;
  /** The request body of a write: JSON as sent, a file only as its sha-256. Absent without a body. */
  request?: StoredRequestBody;
  /** The `Range` header of a byte-range GET (#712), as sent; absent without one. */
  range?: string;
}

interface RecordedResponse extends RecordedRequest {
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
  /** The `Range` header of a GET (#712). */
  range?: string | undefined;
}

/** True for a GET, which a recording names by leaving its method out. */
export const isGet = (method: string | undefined): method is "GET" | undefined =>
  method === undefined || method === "GET";

/** Hex sha-256 of a body: of its canonical JSON (keys sorted), or of its bytes. */
export function bodyHash(body: RequestBody | StoredRequestBody): string {
  if ("sha256" in body) return body.sha256;
  const bytes = "bytes" in body ? body.bytes : Buffer.from(canonicalJson(body.json));
  return createHash("sha256").update(bytes).digest("hex");
}

/** JSON with the keys of every object sorted, so two bodies that differ only in key order match. */
function canonicalJson(value: unknown): string {
  return JSON.stringify(value, (_key, item: unknown) =>
    typeof item === "object" && item !== null && !Array.isArray(item)
      ? Object.fromEntries(Object.entries(item).toSorted(([a], [b]) => (a < b ? -1 : 1)))
      : item,
  );
}

/** File name (without extension) for a recording: readable, unique per target. */
export function recordingName(target: string, request?: RequestKey): string {
  const slug = target
    .replace(/^\//, "")
    .replaceAll(/[^A-Za-z0-9]+/g, "-")
    .replaceAll(/^-+|-+$/g, "")
    .slice(0, 80);
  // a GET (never sent with a body) keeps the name it had before writes were recorded
  if (!request || isGet(request.method)) return getName(slug, target, request?.range);
  const { method, bodyHash: hash = "" } = request;
  return `${method.toLowerCase()}-${slug}-${shortHash(`${method} ${target} ${hash}`)}`;
}

/** A GET's file name; one with a Range header (#712) names the range too, so each range is its own file. */
function getName(slug: string, target: string, range: string | undefined): string {
  if (range === undefined) return `${slug}-${shortHash(target)}`;
  return `${slug}-${range.replaceAll(/[^A-Za-z0-9]+/g, "-")}-${shortHash(`${target} ${range}`)}`;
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
  return text.replaceAll(/\/[^"\s\\]*?\/(?:assets|calibre-mcp-record-[^/"\s\\]+)\/test-library/g, "/test-library");
}

/** What the recorder stores of a metadata lookup's log (#457). */
export const SCRUBBED_LOOKUP_LOG = "(left out by the recorder: it names the recording machine's locale)";

/** How much of a looked-up comment the recorder keeps: a recording line stays under 500 characters. */
const LOOKUP_COMMENT_CHARS = 200;

/** The parts of a metadata lookup's answer the recorder changes; the rest passes through. */
const LookupAnswer = z.looseObject({
  log: z.string().optional(),
  results: z
    .array(z.looseObject({ comments: z.string().optional(), merged_comments: z.string().optional() }))
    .optional(),
});
type LookupAnswer = z.infer<typeof LookupAnswer>;
type LookupResult = NonNullable<LookupAnswer["results"]>[number];

const shortened = (text: string): string =>
  text.length > LOOKUP_COMMENT_CHARS ? `${text.slice(0, LOOKUP_COMMENT_CHARS)}… (shortened by the recorder)` : text;

function shortenComments(result: LookupResult): LookupResult {
  const { comments, merged_comments: merged } = result;
  return {
    ...result,
    ...(comments !== undefined && { comments: shortened(comments) }),
    ...(merged !== undefined && { merged_comments: shortened(merged) }),
  };
}

/**
 * A metadata lookup's answer (#457) without its `log`, which quotes the web pages the sources
 * searched in the recording machine's language and which this server never reads, and with each
 * result's comments shortened: a source's blurb is one long HTML line.
 */
function scrubLookupAnswer(answer: LookupAnswer): LookupAnswer {
  const scrubbed = { ...answer, ...(answer.log !== undefined && { log: SCRUBBED_LOOKUP_LOG }) };
  return answer.results ? { ...scrubbed, results: answer.results.map(shortenComments) } : scrubbed;
}

/** Build a {@link Recording} from raw response parts. Throws if a JSON response does not parse. */
export function toRecording(raw: {
  method?: string;
  target: string;
  requestBody?: RequestBody | undefined;
  range?: string | undefined;
  status: number;
  headers: Record<string, string>;
  body: Uint8Array;
}): Recording {
  const { target, status, body } = raw;
  // fetch decodes the body, so the stored body is plain: keep `content-encoding` out of the headers.
  const { date: _date, "content-encoding": _encoding, ...headers } = raw.headers;
  const response = { ...requestPart(raw, target), status, headers };
  const contentType = headers["content-type"];
  if (!isTextual(contentType)) return { ...response, encoding: "base64", body: Buffer.from(body).toString("base64") };
  const text = scrubLocalPaths(new TextDecoder().decode(body));
  if (!contentType?.startsWith("application/json")) return { ...response, encoding: "utf8", body: text };
  const json: unknown = JSON.parse(text);
  const lookup = target.startsWith("/metadata-download/status/") ? LookupAnswer.safeParse(json) : undefined;
  return { ...response, json: lookup?.success ? scrubLookupAnswer(lookup.data) : json };
}

/**
 * The method, target, stored body and Range header of a recording, in that order; a GET leaves out the
 * method.
 */
function requestPart(
  raw: { method?: string; requestBody?: RequestBody | undefined; range?: string | undefined },
  target: string,
): RecordedRequest {
  const { method, requestBody: body, range } = raw;
  const part: RecordedRequest = isGet(method) ? { target } : { method, target };
  if (body) part.request = "json" in body ? { json: body.json } : { sha256: bodyHash(body) };
  if (range !== undefined) part.range = range;
  return part;
}

/** The body bytes a replay server sends. A JSON body is equivalent to Calibre's, not byte-equal. */
export function bodyBytes(recording: Recording): Buffer {
  if ("json" in recording) return Buffer.from(JSON.stringify(recording.json), "utf8");
  return Buffer.from(recording.body, recording.encoding);
}

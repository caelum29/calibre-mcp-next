// The `tool call` line that closes every tool call (ADR-0020): what it records, the arguments summary
// that keeps metadata text out of the log, what a result contributes, and its level. Ported from the
// Old server's src/call-log.ts (ADR-0017) with ADR-0020's changes: no titles, query up to 512.
import type { ErrorCode } from "../kernel/error-codes.js";
import type { JsonObject, JsonValue } from "../kernel/json.js";
import { capArray, capString, type LogLevel } from "./log-record.js";

/** What the closing line of one tool call carries; `tool` and `call` come from the call's scope. */
export interface ToolCallRecord {
  durationMs: number;
  isError: boolean;
  errorCode?: string;
  /** The error text the model got, cut at 300 characters. */
  error?: string;
  textChars?: number;
  structuredChars?: number;
  libraryId?: string;
  bookIds?: JsonValue[];
  /** Why a successful calibre_search_full_text gave no publication years: the failed read's code. */
  yearsFailure?: ErrorCode;
  /** The JSON-RPC id, to join this line with the client's own MCP log. */
  rpcId?: string | number;
  traceId?: string;
  parentSpanId?: string;
  /** The client's name, when the protocol era tells it; the line's `client` field. */
  client?: string;
  /** A throw's stack; the record trims it to 6 frames. */
  stack?: string;
  args?: JsonObject;
}

// A top-level `query` is the agent's own search text: real query shapes are what the log is read for (#627).
const QUERY_ARG_MAX = 512;
const ARG_ARRAY_MAX = 10;
const ERROR_TEXT_MAX = 300;
// Ids identify things without saying anything about them, so they are safe verbatim.
const ID_KEY = /^(?:ids?|library|.*_ids?|.*Ids?)$/;
// What a write tool sets on a Book: its text never reaches the log, however short (ADR-0020 change 3).
const METADATA_KEYS = new Set(["title", "authors", "tags", "comments", "series", "publisher"]);

const NO_ENUMS: ReadonlySet<string> = new Set();

/**
 * Content-free view of tool arguments: ids, numbers, booleans and the values of `enumKeys` (the
 * parameters the tool declares as closed sets) verbatim, the top-level `query` verbatim up to 512
 * characters, every other string (and every metadata value) as its length. Arrays keep their first
 * 10 items, nested objects shrink to their key names.
 */
export function summarizeArgs(args: unknown, enumKeys: ReadonlySet<string> = NO_ENUMS): JsonObject | undefined {
  if (!isFields(args)) return undefined;
  const out: JsonObject = {};
  for (const [k, v] of Object.entries(args)) {
    if (v === undefined) continue;
    const keep = ID_KEY.test(k) || (enumKeys.has(k) && !METADATA_KEYS.has(k));
    out[k] = k === "query" && typeof v === "string" && v.length <= QUERY_ARG_MAX ? v : summarizeValue(v, keep);
  }
  return Object.keys(out).length > 0 ? out : undefined;
}

// `keep`: the key is an id or a declared enum, so its strings say nothing about a Book.
function summarizeValue(v: JsonValue, keep: boolean): JsonValue {
  if (typeof v === "string") return keep ? v : `[text, ${v.length} chars]`;
  if (Array.isArray(v)) return capArray(v, ARG_ARRAY_MAX, (x) => (isNested(x) ? "{…}" : summarizeValue(x, keep)));
  if (v !== null && typeof v === "object") return { keys: Object.keys(v) };
  return v;
}

/**
 * What a tool hands the line about its call, out of band (never on the wire): the error code it
 * failed with, the Library ID it resolved and the Book ids it acted on.
 */
export interface ToolOutcome {
  errorCode?: ErrorCode;
  libraryId?: string;
  bookIds?: readonly number[];
  yearsFailure?: ErrorCode | undefined;
}

/**
 * What a tool's return value tells the line: its sizes and whether it failed, measured on the result;
 * the error code, Library and Books, as its tool's `outcome` states them (nothing is guessed from text
 * or shape).
 */
export function summarizeResult(result: unknown, outcome: ToolOutcome = {}): ResultSummary {
  const content = isFields(result) ? result["content"] : undefined;
  // An input_required result (a question for the human, ADR-0034) has no content, but still its facts.
  if (!isFields(result) || !Array.isArray(content)) return withFacts({ isError: false }, outcome);
  const texts = content.flatMap((b) => (isFields(b) && typeof b["text"] === "string" ? [b["text"]] : []));
  const out: ResultSummary = { isError: result["isError"] === true };
  if (outcome.errorCode !== undefined) out.errorCode = outcome.errorCode;
  if (out.isError) out.error = capString(texts[0] ?? "", ERROR_TEXT_MAX);
  out.textChars = texts.reduce((n, t) => n + t.length, 0);
  const sc = result["structuredContent"];
  if (isFields(sc)) addStructuredSize(out, sc);
  return withFacts(out, outcome);
}

/** `out` with the Library and the Books the tool stated. */
function withFacts(out: ResultSummary, outcome: ToolOutcome): ResultSummary {
  if (outcome.libraryId !== undefined) out.libraryId = outcome.libraryId;
  if (outcome.bookIds !== undefined && outcome.bookIds.length > 0) out.bookIds = [...outcome.bookIds];
  if (outcome.yearsFailure !== undefined) out.yearsFailure = outcome.yearsFailure;
  return out;
}

/** What a result contributes to the line: everything but the timing and the call's context. */
export type ResultSummary = Pick<
  ToolCallRecord,
  "isError" | "errorCode" | "error" | "textChars" | "structuredChars" | "libraryId" | "bookIds" | "yearsFailure"
>;

function addStructuredSize(out: ResultSummary, sc: Fields): void {
  // A bigint or a cycle cannot be measured: logging never changes the call's result.
  try {
    out.structuredChars = JSON.stringify(sc).length;
  } catch {
    // leave the size out
  }
}

// Server faults are logged at error, so they reach Recent errors; the model fixes the others itself.
const SERVER_FAULT: Record<ErrorCode, boolean> = {
  internal: true,
  login_required: true,
  login_refused: true,
  timeout: true,
  unreachable: true,
  server_error: true,
  bad_response: true,
  // No change to the call fixes these: a write of unknown outcome, a user without write access, or
  // an upload over Calibre's limit, which only the human can raise.
  write_unconfirmed: true,
  write_access_denied: true,
  upload_too_large: true,
  // only the human can update Calibre
  calibre_too_old: true,
  // Only the human can turn Calibre full-text search on, so it belongs in Recent errors.
  fts_disabled: true,
  invalid_query: false,
  library_not_found: false,
  invalid_cursor: false,
  // a stale or forged Widget handle: the model's search runs again, nothing is wrong with the machine
  invalid_handle: false,
  // the Book lacks the Format: the call picks another one
  format_not_found: false,
  // a file gone from the disk: the model reads another Format, as for a damaged one
  format_file_missing: false,
  // no calibre:// handler is this machine's setup, not the call's
  viewer_unavailable: true,
  invalid_position: false,
  invalid_pattern: false,
  pattern_timeout: false,
  book_not_found: false,
  category_item_not_found: false,
  category_not_found: false,
  // a stale or forged Confirmation: the model makes a new Preview and asks the human again
  confirmation_invalid: false,
  invalid_input: false,
  // the model asks the user for a folder it may read; nothing is wrong with the machine
  path_not_allowed: false,
  folder_unreadable: false,
  file_unreadable: false,
  // a converter missing, stuck or failing for no known reason is the server's machine, not the Book
  converter_missing: true,
  image_conversion_unavailable: true,
  conversion_timeout: true,
  extraction_failed: true,
  // the server stopping is not a fault of the machine or the Book
  conversion_aborted: false,
  // the Book itself is the cause: the model picks another Format or Book
  no_extractable_format: false,
  no_text_layer: false,
  file_encrypted: false,
  file_corrupted: false,
  // the models, the network to their host and the disk are this machine's, not the call's
  download_failed: true,
  models_missing: true,
  models_unusable: true,
  disk_full: true,
  // what an Index is missing or is broken by lies on this machine; no other arguments mend it
  index_missing: true,
  index_incompatible: true,
  index_damaged: true,
  index_busy: true,
};

/** A Server fault result is `error`, a result the model fixes by changing its call `warn`, a success `info`. */
export function toolCallLevel(rec: { isError: boolean; errorCode?: string | undefined }): LogLevel {
  if (!rec.isError) return "info";
  return isServerFault(rec.errorCode) ? "error" : "warn";
}

const SERVER_FAULTS: ReadonlySet<string> = new Set(
  Object.entries(SERVER_FAULT).flatMap(([code, fault]) => (fault ? [code] : [])),
);

/** A failure the model cannot fix by changing its call (GLOSSARY: Server fault); SERVER_FAULT decides. */
export function isServerFault(code: string | undefined): boolean {
  return code !== undefined && SERVER_FAULTS.has(code);
}

// W3C Trace Context Level 1 (Recommendation 2021-11-23): every field is lowercase hex (§3.2.2);
// version ff is forbidden (§3.2.2.1); version 00 is exactly the three fields (§3.2.2.2); a higher
// version is parsed by its known fields, anything after the flags' trailing dash ignored (§3.2.4).
/** The two W3C trace ids the line carries; both or neither. */
export interface TraceContext {
  traceId?: string;
  parentSpanId?: string;
}

const TRACEPARENT = /^([\da-f]{2})-([\da-f]{32})-([\da-f]{16})-[\da-f]{2}(-.*)?$/;
const ALL_ZERO = /^0+$/;

/**
 * traceId + parentSpanId from a W3C traceparent; nothing for a missing or invalid one.
 * tracestate and baggage are never logged: vendor-opaque or user data (spec §6 privacy).
 */
export function parseTraceparent(tp: string | undefined): TraceContext {
  const m = tp === undefined ? null : TRACEPARENT.exec(tp.trim());
  if (!m) return {};
  const [, version, traceId = "", parentSpanId = "", rest] = m;
  if (version === "ff" || (version === "00" && rest !== undefined)) return {};
  // all-zero ids are invalid (§3.2.2.3, §3.2.2.4)
  if (ALL_ZERO.test(traceId) || ALL_ZERO.test(parentSpanId)) return {};
  return { traceId, parentSpanId };
}

// Tool arguments and results arrive as JSON (JSON-RPC, structuredContent); optional fields may be undefined.
interface Fields {
  readonly [key: string]: JsonValue | undefined;
}

function isNested(v: JsonValue): boolean {
  return v !== null && typeof v === "object";
}

function isFields(v: unknown): v is Fields {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

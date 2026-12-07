// The one token format of every Cursor (GLOSSARY: Cursor, #389): base64url over JSON with `k`, the
// wire name of the tool that issued it, so a tool tells its own Cursor from another tool's and names
// that tool instead of misreading it. Unsigned by choice: a Signer port exists, but a forged Cursor only
// pages a search the caller could run anyway. There is no version field: an incompatible change of a
// Cursor's fields renames the field or the kind, never changes what an existing field means. Pure.
import { fromBase64Url, toBase64Url } from "./base64url.js";
import type { JsonObject, JsonValue } from "./json.js";
import { err, ok, type Result } from "./result.js";

/** The tools that issue a Cursor, by wire name; a token's `k` is one of them. */
export const CURSOR_KINDS = [
  "calibre_find_books",
  "calibre_search_annotations",
  "calibre_search_notes",
  "calibre_list_category_items",
  "calibre_read_book",
  "calibre_search_in_book",
] as const;

export type CursorKind = (typeof CURSOR_KINDS)[number];

/**
 * Why a Cursor was refused: `unreadable` = not one this server issued as it is (an older one
 * included), `other_tool` = issued by `tool`, not by the tool it was given to. Each tool adds its own
 * `Reason`s, the checks of its call against what its Cursor continues.
 */
export type InvalidCursor<Reason extends string = never> =
  | { code: "invalid_cursor"; reason: "unreadable" | Reason }
  | { code: "invalid_cursor"; reason: "other_tool"; tool: CursorKind };

const UNREADABLE = { code: "invalid_cursor", reason: "unreadable" } as const;

/** The token `kind` issues for `fields`. */
export function encodeCursor(kind: CursorKind, fields: JsonObject): string {
  return toBase64Url(JSON.stringify({ ...fields, k: kind }));
}

/** The fields of a token `kind` issued, without `k`; a refusal for anything else. */
export function decodeCursor(token: string, kind: CursorKind): Result<JsonObject, InvalidCursor> {
  const parsed = recordOf(token);
  if (!parsed) return err(UNREADABLE);
  const { k, ...fields } = parsed;
  // a `k` outside CURSOR_KINDS is refused unread, so text from a token never reaches a result
  if (!isKind(k)) return err(UNREADABLE);
  return k === kind ? ok(fields) : err({ code: "invalid_cursor", reason: "other_tool", tool: k });
}

/**
 * The position a token `kind` issued names, as `positionOf` reads it from the fields, or why it
 * was refused: fields `positionOf` cannot read (undefined) are `unreadable`.
 */
export function decodePosition<P extends object>(
  token: string,
  kind: CursorKind,
  positionOf: (fields: JsonObject) => P | undefined,
): P | InvalidCursor {
  const fields = decodeCursor(token, kind);
  if (!fields.ok) return fields.error;
  return positionOf(fields.value) ?? UNREADABLE;
}

/** Whether a decoder gave a refusal rather than its position. */
export const isInvalidCursor = <P extends object, R extends string>(
  decoded: P | InvalidCursor<R>,
): decoded is InvalidCursor<R> => "code" in decoded;

/** What the model reads when a tool was given another tool's Cursor: where it belongs, and how to go on here. */
export function describeOtherToolCursor(issuer: CursorKind, tool: CursorKind): string {
  return `This cursor continues ${issuer}: pass it there, or call ${tool} without a cursor.`;
}

/** A non-negative integer: an offset, a count, a Book id. */
export const isCount = (value: unknown): value is number => Number.isSafeInteger(value) && Number(value) >= 0;

/** The JSON object a token holds, or undefined when it holds none. */
function recordOf(token: string): JsonObject | undefined {
  let parsed: unknown;
  try {
    parsed = JSON.parse(fromBase64Url(token));
  } catch {
    return undefined;
  }
  return isRecord(parsed) ? parsed : undefined;
}

const isRecord = (value: unknown): value is JsonObject =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const isKind = (value: JsonValue | undefined): value is CursorKind => CURSOR_KINDS.some((kind) => kind === value);

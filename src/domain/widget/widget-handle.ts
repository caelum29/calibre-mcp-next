// The Handle a Widget resolves (ADR-0012, GLOSSARY *Handle*): the Library and the ranked Book ids
// the model saw, with the search's label, signed through the Signer port because it comes back from
// the client. Any server process on one Data directory reads it; nothing is cached. Pure.
import { fromBase64Url, toBase64Url } from "../kernel/base64url.js";
import type { JsonObject } from "../kernel/json.js";
import { err, ok, type Result } from "../kernel/result.js";

/** What a Handle's signature needs; the Signer port (src/app/ports/runtime.ts) has this shape. */
export interface HandleSigner {
  sign(payload: string): string;
  verify(payload: string, signature: string): boolean;
}

/** What a Widget handle names. */
export interface WidgetHandle {
  libraryId: string;
  /** The Book ids in the order the model saw them. */
  bookIds: number[];
  /** What the Widget shows as its heading, such as the search expression; null without one. */
  label: string | null;
}

/** A Handle this server did not issue, one changed since, or one an older version wrote. */
export interface InvalidHandle {
  code: "invalid_handle";
}

/** Bump when the payload's shape changes: older Handles are then refused, never misread. */
const VERSION = 1;

const INVALID = err<InvalidHandle>({ code: "invalid_handle" });

/** The longest label a Handle carries; a longer one is cut. */
export const MAX_LABEL_CHARS = 120;

/** The signed Handle of `what`: base64url JSON, a dot, the signature of that text. */
export function issueWidgetHandle(
  signer: HandleSigner,
  what: { libraryId: string; bookIds: readonly number[]; label?: string | undefined },
): string {
  return signClaims(signer, {
    v: VERSION,
    l: what.libraryId,
    ids: [...what.bookIds],
    // the label is a heading: a long search expression must not make every handle long
    ...(what.label !== undefined && { q: what.label.slice(0, MAX_LABEL_CHARS) }),
  });
}

/** `claims` as a signed token: base64url JSON, a dot, the signature of that text. */
export function signClaims(signer: HandleSigner, claims: JsonObject): string {
  const payload = toBase64Url(JSON.stringify(claims));
  return `${payload}.${signer.sign(payload)}`;
}

/** The Signer could not sign: the HMAC adapter found no key it could read or store. */
export interface SignerUnavailable {
  code: "signer_unavailable";
  reason: string;
}

/** The Handle `sign` makes, or signer_unavailable when the Signer throws on its first key read or write. */
export function signedOrUnavailable(sign: () => string): Result<string, SignerUnavailable> {
  try {
    return ok(sign());
  } catch (error) {
    // The adapter throws on its first key read or write (hmac-signer.ts); a missing Widget, not a bug.
    return err({ code: "signer_unavailable", reason: error instanceof Error ? error.message : String(error) });
  }
}

// JSON.parse answers `any`: narrowed once here, at the boundary; an array fails the version check.
const isClaims = (value: unknown): value is JsonObject => typeof value === "object" && value !== null;

const isId = (value: unknown): value is number => Number.isSafeInteger(value) && Number(value) > 0;

/** What a Handle names, once its signature and shape check out; invalid_handle for anything else. */
export function readWidgetHandle(signer: HandleSigner, token: string): Result<WidgetHandle, InvalidHandle> {
  const claims = verifiedClaims(signer, token);
  const handle = claims && widgetHandleOf(claims);
  return handle ? ok(handle) : INVALID;
}

/** The claims of a token whose signature checks out; undefined for any other token. */
export function verifiedClaims(signer: HandleSigner, token: string): JsonObject | undefined {
  const dot = token.indexOf(".");
  if (dot < 0) return undefined;
  const payload = token.slice(0, dot);
  if (!signer.verify(payload, token.slice(dot + 1))) return undefined;
  let parsed: unknown;
  try {
    parsed = JSON.parse(fromBase64Url(payload));
  } catch {
    return undefined;
  }
  return isClaims(parsed) ? parsed : undefined;
}

function widgetHandleOf({ v, l, ids, q }: JsonObject): WidgetHandle | undefined {
  const valid =
    v === VERSION &&
    typeof l === "string" &&
    Array.isArray(ids) &&
    ids.every(isId) &&
    (q === undefined || typeof q === "string");
  return valid ? { libraryId: l, bookIds: ids, label: q ?? null } : undefined;
}

const LINE_LABEL = "Widget handle: ";
const LINE = /^Widget handle: (\S+)$/m;

/**
 * The text line that carries a Handle. Claude Desktop hands a Widget only the result's text
 * (calibre-mcp#21), so the Widget finds its Handle on this line.
 */
export const widgetHandleLine = (handle: string): string => `${LINE_LABEL}${handle}`;

/** The Handle a result text carries; undefined when it has none. */
export function widgetHandleOfText(text: string): string | undefined {
  return LINE.exec(text)?.[1];
}

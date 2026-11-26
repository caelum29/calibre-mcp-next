// The Cursor of a search (GLOSSARY: Cursor, Handle): an opaque token that names where the next
// page of one search starts, bound to its Library and expression. It carries everything needed
// to continue, so no server-side state is kept. Not signed: a forged offset only pages the same
// search, which the caller could ask for anyway. Pure: base64url over JSON, no node: imports.

/** Where a page of a search starts. */
export interface SearchPosition {
  libraryId: string;
  query: string;
  offset: number;
}

/** Bump when the token's shape changes: older tokens are then refused, never misread. */
const VERSION = 1;

function toBase64Url(text: string): string {
  const binary = Array.from(new TextEncoder().encode(text), (byte) => String.fromCodePoint(byte)).join("");
  return btoa(binary).replaceAll("+", "-").replaceAll("/", "_").replace(/=+$/, "");
}

function fromBase64Url(token: string): string {
  const binary = atob(token.replaceAll("-", "+").replaceAll("_", "/"));
  const bytes = Uint8Array.from(binary, (char) => char.codePointAt(0) ?? 0);
  return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
}

export function encodeSearchCursor(position: SearchPosition): string {
  return toBase64Url(JSON.stringify({ v: VERSION, l: position.libraryId, q: position.query, o: position.offset }));
}

/** The position a token names, or undefined for anything this server did not issue. */
export function decodeSearchCursor(token: string): SearchPosition | undefined {
  let parsed: unknown;
  try {
    parsed = JSON.parse(fromBase64Url(token));
  } catch {
    return undefined;
  }
  return isToken(parsed) ? { libraryId: parsed.l, query: parsed.q, offset: parsed.o } : undefined;
}

function isToken(value: unknown): value is { v: number; l: string; q: string; o: number } {
  if (typeof value !== "object" || value === null) return false;
  if (!("v" in value && "l" in value && "q" in value && "o" in value)) return false;
  const { v, l, q, o } = value;
  return v === VERSION && typeof l === "string" && typeof q === "string" && Number.isSafeInteger(o) && Number(o) >= 0;
}

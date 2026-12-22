// The Reader's Handle (ADR-0051, ADR-0054, GLOSSARY *Handle*, *Reader*): the file calibre_show_book
// opened, its version, and the place it opened, signed through the Signer port because it comes back
// from the client. The bytes tool serves chunks of that file only while its version holds. Pure.
import type { FormatFile } from "../book/format-range.js";
import type { JsonObject } from "../kernel/json.js";
import { err, ok, type Result } from "../kernel/result.js";
import { signClaims, verifiedClaims, type HandleSigner, type InvalidHandle } from "./widget-handle.js";

/** What a Reader's Handle names: the Format file, its Format upper case as Calibre lists it (`PDF`), its version and the place opened. */
export interface ReaderHandle extends FormatFile {
  /** The served file's version, Calibre's ETag as #712 recorded it. */
  version: string;
  /** The PDF page it was opened at, from 1. */
  page: number;
  /** The character offset it was opened at, when one was given. */
  offset?: number;
  /** The quote the model asked the Reader to mark, when it gave one. */
  highlight?: string;
  /** Set for a PDF without a text layer alone: its Book text is not asked for again. */
  scan?: true;
}

/** A failure on the file a valid Handle names: the Library and the Book it names, for the Server log. */
export type InReaderFile<E> = E & { libraryId: string; bookId: number };

/** Bump when the payload's shape changes: older Handles are then refused, never misread. */
const VERSION = 2;

// The kind keeps a Widget handle and a Reader's Handle apart, whatever their claims share.
const KIND = "reader";

/** The signed Handle of `what`: base64url JSON, a dot, the signature of that text. */
export function issueReaderHandle(signer: HandleSigner, what: ReaderHandle): string {
  return signClaims(signer, {
    v: VERSION,
    k: KIND,
    l: what.libraryId,
    b: what.bookId,
    f: what.format,
    e: what.version,
    p: what.page,
    ...(what.offset !== undefined && { o: what.offset }),
    ...(what.highlight !== undefined && { h: what.highlight }),
    ...(what.scan && { s: true }),
  });
}

/** What a Reader's Handle names, once its signature and shape check out; invalid_handle for anything else. */
export function readReaderHandle(signer: HandleSigner, token: string): Result<ReaderHandle, InvalidHandle> {
  const claims = verifiedClaims(signer, token);
  const handle = claims && readerHandleOf(claims);
  return handle ? ok(handle) : err({ code: "invalid_handle" });
}

function readerHandleOf(claims: JsonObject): ReaderHandle | undefined {
  const file = fileOf(claims);
  const place = placeOf(claims);
  return file && place && { ...file, ...place };
}

function fileOf({ v, k, l, b, f, e }: JsonObject): (FormatFile & Pick<ReaderHandle, "version">) | undefined {
  const valid =
    v === VERSION &&
    k === KIND &&
    typeof l === "string" &&
    Number.isSafeInteger(b) &&
    typeof f === "string" &&
    typeof e === "string";
  return valid ? { libraryId: l, bookId: Number(b), format: f, version: e } : undefined;
}

/** The place part of a {@link ReaderHandle}. */
export type OpenedPlace = Pick<ReaderHandle, "page" | "offset" | "highlight" | "scan">;

function placeOf({ p, o, h, s }: JsonObject): OpenedPlace | undefined {
  const valid =
    Number.isSafeInteger(p) &&
    (o === undefined || Number.isSafeInteger(o)) &&
    (h === undefined || typeof h === "string") &&
    (s === undefined || s === true);
  if (!valid) return undefined;
  return {
    page: Number(p),
    ...(o !== undefined && { offset: Number(o) }),
    ...(h !== undefined && { highlight: h }),
    ...(s === true && { scan: s }),
  };
}

/** The file a Handle names, without its version and place: what the Content Server is asked about. */
export const readerFileOf = ({ libraryId, bookId, format }: ReaderHandle): FormatFile => ({
  libraryId,
  bookId,
  format,
});

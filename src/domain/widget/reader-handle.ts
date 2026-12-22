// The Reader's Handle (ADR-0051, GLOSSARY *Handle*, *Reader*): the Library, the Book, the Format and
// the version of the file calibre_show_book opened, signed through the Signer port because it comes
// back from the client. The bytes tool serves chunks of that file only while its version holds. Pure.
import type { FormatFile } from "../book/format-range.js";
import type { JsonObject } from "../kernel/json.js";
import { err, ok, type Result } from "../kernel/result.js";
import { signClaims, verifiedClaims, type HandleSigner, type InvalidHandle } from "./widget-handle.js";

/** What a Reader's Handle names: the Format file, its Format upper case as Calibre lists it (`PDF`), and its version. */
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
const VERSION = 1;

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
  });
}

/** What a Reader's Handle names, once its signature and shape check out; invalid_handle for anything else. */
export function readReaderHandle(signer: HandleSigner, token: string): Result<ReaderHandle, InvalidHandle> {
  const claims = verifiedClaims(signer, token);
  const handle = claims && readerHandleOf(claims);
  return handle ? ok(handle) : err({ code: "invalid_handle" });
}

function readerHandleOf({ v, k, l, b, f, e }: JsonObject): ReaderHandle | undefined {
  const valid =
    v === VERSION &&
    k === KIND &&
    typeof l === "string" &&
    Number.isSafeInteger(b) &&
    typeof f === "string" &&
    typeof e === "string";
  return valid ? { libraryId: l, bookId: Number(b), format: f, version: e, page: 0 } : undefined;
}

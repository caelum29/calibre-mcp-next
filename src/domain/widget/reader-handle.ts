// The Reader's Handle (ADR-0051, GLOSSARY *Handle*, *Reader*): the Library, the Book, the Format and
// the version of the file calibre_show_book opened, signed through the Signer port because it comes
// back from the client. The bytes tool serves chunks of that file only while its version holds. Pure.
import type { Result } from "../kernel/result.js";
import type { HandleSigner, InvalidHandle } from "./widget-handle.js";

/** What a Reader's Handle names. */
export interface ReaderHandle {
  libraryId: string;
  bookId: number;
  /** Upper case, as Calibre lists it (`PDF`). */
  format: string;
  /** The served file's version, Calibre's ETag as #712 recorded it. */
  version: string;
}

/** The signed Handle of `what`: base64url JSON, a dot, the signature of that text. */
export function issueReaderHandle(_signer: HandleSigner, _what: ReaderHandle): string {
  throw new Error("not implemented");
}

/** What a Reader's Handle names, once its signature and shape check out; invalid_handle for anything else. */
export function readReaderHandle(_signer: HandleSigner, _token: string): Result<ReaderHandle, InvalidHandle> {
  throw new Error("not implemented");
}

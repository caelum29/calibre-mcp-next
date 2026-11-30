// Removing Books (calibre_remove_books, #34): the Preview a first call shows, the report of a
// removal the human confirmed or declined, the failures only a removal has, and their text. Calibre
// moves removed Books to its trash, so every text says where they went. Pure.
import type { ContentServerError } from "../content-server/content-server-error.js";

/** One Book of a Preview or a removal, with its page in Calibre's web UI for the human to check. */
export interface RemovalBook {
  id: number;
  title: string;
  authors: string[];
  link: string;
}

/** What a removal would do: shown before anything changes, with the Confirmation that applies it. */
export interface RemovalPreview {
  outcome: "preview";
  libraryId: string;
  books: RemovalBook[];
  /** Ids the call asked for that are no Book of the Library. */
  notFound: number[];
  /** The signed Confirmation token of this Preview. */
  confirmation: string;
  /** ISO time from which the Confirmation is refused. */
  expiresAt: string;
}

/** A removal the Content Server applied: the Books are in Calibre's trash. */
export interface Removal {
  outcome: "removed";
  libraryId: string;
  books: RemovalBook[];
  notFound: number[];
  /** The answer was lost, and a read afterwards found the Books gone (ADR-0027). */
  confirmedByReRead: boolean;
}

/** The human said no to the Preview: nothing changed. */
export interface RemovalDeclined {
  outcome: "declined";
  libraryId: string;
  bookIds: number[];
}

/** What one calibre_remove_books call did. */
export type RemovalReport = RemovalPreview | Removal | RemovalDeclined;

/** No id the call gave is a Book of the Library: there is nothing to preview. */
export interface NoBookFound {
  code: "book_not_found";
  ids: number[];
}

/** A removal sent with no answer, or answered 5xx, that one read did not confirm, per Book (ADR-0027). */
export type RemovalUnconfirmed = Extract<ContentServerError, { code: "write_unconfirmed" }> & {
  /** Previewed Books the read no longer found: those are in Calibre's trash. */
  gone: number[];
  /** Previewed Books the read still found. */
  remaining: number[];
};

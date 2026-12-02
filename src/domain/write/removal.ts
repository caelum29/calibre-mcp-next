// Removing Books (calibre_remove_books, #34): the Preview a first call shows, the report of a
// removal the human confirmed or declined, the failures only a removal has, and their text. Calibre
// moves removed Books to its trash, so every text says where they went. Pure.
import { UNTRUSTED_FENCE_LEGEND } from "../book-text/untrusted-fence.js";
import type { ContentServerError } from "../content-server/content-server-error.js";
import type { ConfirmationRefused } from "./confirmation.js";
import type { ConfirmedCall } from "./confirmation-text.js";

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

/** The Books a report is about: the ones previewed or removed, or the ones a declined call keeps. */
export function removalBookIds(report: RemovalReport): number[] {
  return report.outcome === "declined" ? report.bookIds : report.books.map((book) => book.id);
}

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

/** Puts Calibre metadata (titles, authors) inside the result's Untrusted fence (#117). */
export type WrapMetadata = (text: string) => string;

const bookCount = (n: number): string => `${n} Book${n === 1 ? "" : "s"}`;

const idList = (ids: readonly number[]): string => ids.join(", ");

/** One Book's title and authors, as the human and the fence show them. */
const named = (book: RemovalBook): string =>
  `Book ${book.id}: ${book.title}${book.authors.length > 0 ? `, by ${book.authors.join(", ")}` : ""}`;

/** The id and web UI link of each Book, then their titles and authors inside the fence. */
function bookLines(list: readonly RemovalBook[], wrap: WrapMetadata): string[] {
  return [
    ...list.map((book) => `- Book ${book.id}: ${book.link}`),
    `${UNTRUSTED_FENCE_LEGEND} Titles and authors as Calibre stores them:`,
    wrap(list.map(named).join("\n")),
  ];
}

function notFoundLine(libraryId: string, notFound: readonly number[]): string[] {
  return notFound.length > 0 ? [`Not found in Library ${libraryId}, so left out: ${idList(notFound)}.`] : [];
}

/** The in-band Preview: what would go to the trash, and how to apply it once the user says yes. */
export function formatRemovalPreview(preview: RemovalPreview, wrap: WrapMetadata): string {
  return [
    `This is a preview, nothing removed yet: ${bookCount(preview.books.length)} of Library ${preview.libraryId} would go to Calibre's trash, where the user can restore them.`,
    ...bookLines(preview.books, wrap),
    ...notFoundLine(preview.libraryId, preview.notFound),
    `Show this list to the user. Only after the user says yes, call calibre_remove_books again with the same book_ids and confirmation "${preview.confirmation}". It expires at ${preview.expiresAt}, and is refused if any of these Books changes first.`,
  ].join("\n");
}

/** The form message the human answers: the Books by title, with links, and where they would go. */
export function formatRemovalQuestion(preview: RemovalPreview): string {
  return [
    `Remove ${bookCount(preview.books.length)} from Library ${preview.libraryId}? They go to Calibre's trash, where you can restore them.`,
    ...preview.books.map((book) => `- ${named(book)} (${book.link})`),
    ...notFoundLine(preview.libraryId, preview.notFound),
  ].join("\n");
}

/** A removal Calibre applied. */
export function formatRemoval(removal: Removal, wrap: WrapMetadata): string {
  const lines = [
    `Removed ${bookCount(removal.books.length)} (in Calibre's trash) from Library ${removal.libraryId}. The user can restore removed Books there.`,
    ...bookLines(removal.books, wrap),
    ...notFoundLine(removal.libraryId, removal.notFound),
  ];
  if (removal.confirmedByReRead) lines.push("Calibre's answer was lost; a read afterwards found the Books gone.");
  return lines.join("\n");
}

/** The human said no: nothing changed, and the model should not ask again unprompted. */
export function formatRemovalDeclined(declined: RemovalDeclined): string {
  return `The user declined: nothing removed. Books ${idList(declined.bookIds)} stay in Library ${declined.libraryId}. Do not call again unless the user asks.`;
}

/** How a refused Confirmation names this tool. */
export const REMOVAL_CALL: ConfirmedCall = {
  tool: "calibre_remove_books",
  undone: "removed",
  callParams: "other book_ids or another Library",
};

const NEW_PREVIEW =
  "Nothing was removed. Call calibre_remove_books without confirmation for a new Preview, and show it to the user again.";

/** Why a Confirmation did not apply, and the one next step: a new Preview. */
export function describeConfirmationRefused(error: ConfirmationRefused): string {
  switch (error.reason) {
    case "unreadable":
      return `The confirmation is not one this server issued, or it was altered. ${NEW_PREVIEW}`;
    case "expired":
      return `The confirmation has expired. ${NEW_PREVIEW}`;
    case "other_call":
      return `The confirmation is for other book_ids or another Library than this call names. ${NEW_PREVIEW}`;
    case "books_changed": {
      const parts = [
        ...(error.changed.length > 0 ? [`Books changed since the Preview: ${idList(error.changed)}`] : []),
        ...(error.gone.length > 0 ? [`Books no longer in the Library: ${idList(error.gone)}`] : []),
      ];
      return `${parts.join(". ")}. ${NEW_PREVIEW}`;
    }
  }
}

/** None of the ids is a Book of the Library. */
export function describeNoBookFound(error: NoBookFound & { libraryId: string }): string {
  return `Library ${error.libraryId} has no Book with id ${idList(error.ids)}. Look the ids up with calibre_find_books.`;
}

/** Whether a write_unconfirmed failure is a removal's, with the read that followed it. */
export function isRemovalUnconfirmed(
  error: Extract<ContentServerError, { code: "write_unconfirmed" }> | RemovalUnconfirmed,
): error is RemovalUnconfirmed {
  return "remaining" in error;
}

/** A removal of unknown outcome, per Book: the ones a read found gone and the ones still there. */
export function describeRemovalUnconfirmed(error: RemovalUnconfirmed): string {
  const answer =
    error.status === undefined ? "sent no answer to the removal" : `answered the removal with HTTP ${error.status}`;
  const gone = error.gone.length > 0 ? ` Gone, so in Calibre's trash: Books ${idList(error.gone)}.` : "";
  return `The Content Server at ${error.url} ${answer}, and a read afterwards still finds Books ${idList(error.remaining)}.${gone} Check the Books still there in Calibre before calling again.`;
}

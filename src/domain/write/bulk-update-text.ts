// The text of a calibre_update_books result (#243): the in-band Preview, the form the human answers,
// the per-Book outcomes of an applied change with the ids to retry, and the call that had nothing to
// change. Every fact of structuredContent is in it too (ADR-0010); titles and authors are fenced. Pure.
import { UNTRUSTED_FENCE_LEGEND } from "../book-text/untrusted-fence.js";
import { describeContentServerError } from "../content-server/content-server-error.js";
import type {
  BookOutcome,
  BulkBook,
  BulkUpdate,
  BulkUpdateDeclined,
  BulkUpdatePreview,
  BulkUpdateReport,
  NothingToChange,
  TagDiff,
} from "./bulk-update-report.js";
import type { ConfirmationRefused } from "./confirmation.js";
import type { WrapMetadata } from "./removal.js";

const bookCount = (n: number): string => `${n} Book${n === 1 ? "" : "s"}`;

const idList = (ids: readonly number[]): string => ids.join(", ");

const tagList = (tags: readonly string[]): string => JSON.stringify(tags);

const diff = (tags: TagDiff): string => `tags ${tagList(tags.before)} → ${tagList(tags.after)}`;

/** One Book's title and authors, as the human and the fence show them. */
const named = (book: BulkBook): string =>
  `Book ${book.id}: ${book.title}${book.authors.length > 0 ? `, by ${book.authors.join(", ")}` : ""}`;

/** The titles and authors of `books` inside the fence. */
const fencedNames = (books: readonly BulkBook[], wrap: WrapMetadata): string[] =>
  books.length === 0
    ? []
    : [`${UNTRUSTED_FENCE_LEGEND} Titles and authors as Calibre stores them:`, wrap(books.map(named).join("\n"))];

const unchangedLine = (unchanged: readonly number[]): string[] =>
  unchanged.length > 0 ? [`Unchanged, as the change would leave them: Books ${idList(unchanged)}.`] : [];

function notFoundLine(libraryId: string, notFound: readonly number[]): string[] {
  return notFound.length > 0 ? [`Not found in Library ${libraryId}, so left out: ${idList(notFound)}.`] : [];
}

/** The Books a report is about: the ones previewed or written, or the ones a declined call keeps. */
export function bulkUpdateBookIds(report: BulkUpdateReport): number[] {
  switch (report.outcome) {
    case "declined":
      return report.bookIds;
    case "nothing_to_change":
      return report.unchanged;
    default:
      return report.books.map((book) => book.id);
  }
}

/** The in-band Preview: each changing Book's tags, and how to apply it once the user says yes. */
export function formatBulkUpdatePreview(preview: BulkUpdatePreview, wrap: WrapMetadata): string {
  return [
    `This is a preview, nothing changed yet: the tags of ${bookCount(preview.books.length)} of Library ${preview.libraryId} would change.`,
    ...preview.books.map((book) => `- Book ${book.id}: ${diff(book.tags)} (${book.link})`),
    ...unchangedLine(preview.unchanged),
    ...notFoundLine(preview.libraryId, preview.notFound),
    ...fencedNames(preview.books, wrap),
    `Show this list to the user. Only after the user says yes, call calibre_update_books again with the same book_ids, add_tags and remove_tags and confirmation "${preview.confirmation}". It expires at ${preview.expiresAt}, and is refused if any of these Books changes first.`,
  ].join("\n");
}

/** The form message the human answers: the changing Books by title, with links and their tags. */
export function formatBulkUpdateQuestion(preview: BulkUpdatePreview): string {
  return [
    `Change the tags of ${bookCount(preview.books.length)} in Library ${preview.libraryId}?`,
    ...preview.books.map((book) => `- ${named(book)} (${book.link}): ${diff(book.tags)}`),
    ...unchangedLine(preview.unchanged),
    ...notFoundLine(preview.libraryId, preview.notFound),
  ].join("\n");
}

/** One Book's line of an applied change: its outcome, its tags and why it failed. */
function outcomeLine(book: BookOutcome): string {
  const head = `- Book ${book.id}: ${book.outcome}`;
  switch (book.outcome) {
    case "unchanged":
      return `${head} (${book.link})`;
    case "applied":
      return `${head}, ${diff(book.tags)} (${book.link})${book.confirmedByReRead ? "; Calibre's answer was lost, and a read afterwards showed the tags" : ""}`;
    case "not_attempted":
      return `${head}, would be ${diff(book.tags)} (${book.link})`;
    case "failed":
    case "unconfirmed":
      return `${head} [${book.error.code}], ${diff(book.tags)} (${book.link}): ${describeContentServerError(book.error)}`;
  }
}

const count = (books: readonly BookOutcome[], outcome: BookOutcome["outcome"]): number =>
  books.filter((book) => book.outcome === outcome).length;

const OUTCOMES = ["applied", "unchanged", "failed", "unconfirmed", "not_attempted"] as const;

/** The counts of an applied change, then where it stopped and what to do about it. */
function summary(update: BulkUpdate): string[] {
  const { books } = update;
  const counts = OUTCOMES.flatMap((outcome) => {
    const n = count(books, outcome);
    return n > 0 ? [`${n} ${outcome}`] : [];
  });
  const lines = [
    `The tags of ${bookCount(books.length)} of Library ${update.libraryId} were updated: ${counts.join(", ")}.`,
  ];
  const stop = books.find((book) => book.outcome === "failed" || book.outcome === "unconfirmed");
  if (stop?.outcome === "unconfirmed") {
    lines.push(
      `Stopped at Book ${stop.id}, an Unconfirmed write: check its tags in Calibre before calling again for it.`,
    );
  } else if (stop) lines.push(`Stopped at Book ${stop.id}, which Calibre did not write.`);
  return lines;
}

/** The ids to retry, and the call that does it. */
const retryLine = (retryIds: readonly number[]): string[] =>
  retryIds.length > 0
    ? [
        `retry_ids: ${idList(retryIds)}. Call calibre_update_books with these as book_ids and the same add_tags and remove_tags for a new Preview.`,
      ]
    : [];

/** An applied change: the counts, each Book's outcome, and the ids to retry. */
export function formatBulkUpdate(update: BulkUpdate, wrap: WrapMetadata): string {
  return [
    ...summary(update),
    ...update.books.map(outcomeLine),
    ...notFoundLine(update.libraryId, update.notFound),
    ...fencedNames(update.books, wrap),
    ...retryLine(update.retryIds),
  ].join("\n");
}

/** Every Book already is as the change would leave it: no Confirmation was asked. */
export function formatNothingToChange(nothing: NothingToChange): string {
  return [
    `Nothing to change (nothing_to_change), so no confirmation is needed: Books ${idList(nothing.unchanged)} of Library ${nothing.libraryId} already have these tags.`,
    ...notFoundLine(nothing.libraryId, nothing.notFound),
  ].join("\n");
}

/** The human said no: nothing changed, and the model should not ask again unprompted. */
export function formatBulkUpdateDeclined(declined: BulkUpdateDeclined): string {
  return `The user declined: nothing changed. Books ${idList(declined.bookIds)} of Library ${declined.libraryId} keep their tags. Do not call again unless the user asks.`;
}

const NEW_PREVIEW =
  "Nothing was changed. Call calibre_update_books without confirmation for a new Preview, and show it to the user again.";

/** Why a Confirmation did not apply, and the one next step: a new Preview. */
export function describeBulkConfirmationRefused(error: ConfirmationRefused): string {
  switch (error.reason) {
    case "unreadable":
      return `The confirmation is not one this server issued for calibre_update_books, or it was altered. ${NEW_PREVIEW}`;
    case "expired":
      return `The confirmation has expired. ${NEW_PREVIEW}`;
    case "other_call":
      return `The confirmation is for other book_ids, other add_tags or remove_tags, or another Library than this call names. ${NEW_PREVIEW}`;
    case "books_changed": {
      const parts = [
        ...(error.changed.length > 0 ? [`Books changed since the Preview: ${idList(error.changed)}`] : []),
        ...(error.gone.length > 0 ? [`Books no longer in the Library: ${idList(error.gone)}`] : []),
      ];
      return `${parts.join(". ")}. ${NEW_PREVIEW}`;
    }
  }
}

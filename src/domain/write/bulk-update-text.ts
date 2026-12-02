// The text of a calibre_update_books result (#243 to #246): the in-band Preview, with each Book's
// changing tags and Fields and each value written in the Library's spelling (ADR-0039), the form the
// human answers, the per-Book outcomes of an applied change with the ids to retry, and the call that
// had nothing to change. Every fact of structuredContent is in it too (ADR-0010); titles and authors
// are fenced. A result over the ~8K-token budget lists only the Books that failed one by one. Pure.
import { UNTRUSTED_FENCE_LEGEND } from "../book-text/untrusted-fence.js";
import { describeContentServerError } from "../content-server/content-server-error.js";
import type { JsonValue } from "../kernel/json.js";
import {
  changedFieldsOf,
  isSearchPreview,
  type BookOutcome,
  type BulkBook,
  type BulkUpdate,
  type BulkUpdateDeclined,
  type BulkUpdatePreview,
  type ChangedBook,
  type IdsPreview,
  type NothingToChange,
  type SearchPreview,
} from "./bulk-update-report.js";
import { shown } from "./book-update.js";
import { CHANGE_PARAMETERS } from "./bulk-update.js";
import type { ConfirmationRefused } from "./confirmation.js";
import type { ConfirmedCall } from "./confirmation-text.js";
import type { WrapMetadata } from "./removal.js";

const bookCount = (n: number): string => `${n} Book${n === 1 ? "" : "s"}`;

const idList = (ids: readonly number[]): string => ids.join(", ");

// A tag list is shown whole: the human confirms every tag a Book keeps; another Field may be cut.
const valueOf = (field: string, value: JsonValue): string => (field === "tags" ? JSON.stringify(value) : shown(value));

/** What changes on one Book: its tags when they change, then each other Field that does (#246). */
const diff = (book: ChangedBook): string =>
  changedFieldsOf(book)
    .map(({ field, before, after }) => `${field} ${valueOf(field, before)} → ${valueOf(field, after)}`)
    .join("; ");

/** What a change touches on these Books: "tags" when only tags change, else "metadata" (#246). */
const touched = (books: readonly BulkBook[]): string =>
  books.some((book) => "fields" in book && book.fields !== undefined) ? "metadata" : "tags";

/** One Book's title and authors, as the human and the fence show them. */
const named = (book: BulkBook): string =>
  `Book ${book.id}: ${book.title}${book.authors.length > 0 ? `, by ${book.authors.join(", ")}` : ""}`;

/** The titles and authors of `books` inside the fence. */
const fencedNames = (books: readonly BulkBook[], wrap: WrapMetadata): string[] => [
  `${UNTRUSTED_FENCE_LEGEND} Titles and authors as Calibre stores them:`,
  wrap(books.map(named).join("\n")),
];

const unchangedLine = (unchanged: readonly number[]): string[] =>
  unchanged.length > 0 ? [`Unchanged, as the change would leave them: Books ${idList(unchanged)}.`] : [];

function notFoundLine(libraryId: string, notFound: readonly number[]): string[] {
  return notFound.length > 0 ? [`Not found in Library ${libraryId}, so left out: ${idList(notFound)}.`] : [];
}

/** The query as the text names it; the model wrote it, so it is not Book text to fence. */
const namedQuery = (query: string): string => `the query "${query}"`;

const previewLine = (book: ChangedBook): string => `- Book ${book.id}: ${diff(book)} (${book.link})`;

const unlistedLine = (preview: SearchPreview): string[] => {
  const unlisted = preview.unlistedCount;
  const books = unlisted === 1 ? "Book" : "Books";
  return unlisted > 0
    ? [`- and ${unlisted} more ${books} whose ${touched(preview.books)} would change the same way.`]
    : [];
};

/** A whole tag list replaces each Book's own: every tag not in it goes (#246, old #370). */
const replaceLine = (preview: BulkUpdatePreview): string[] =>
  preview.replacesTags
    ? ["tags replaces each Book's whole tag list: the change drops every other tag, as each Book's tags after show."]
    : [];

const unchangedCountLine = (preview: SearchPreview): string =>
  `${preview.unchangedCount} of the ${bookCount(preview.found)} already are as the change would leave them.`;

/**
 * What a change of case reaches beyond the Selection: Calibre keeps one tag per name in any case, so
 * setting `to` on one Book renames the tag on every Book (#245 recording, old #332).
 */
const reachLines = (preview: BulkUpdatePreview): string[] =>
  (preview.caseRenames ?? []).map(
    (rename) =>
      `Renaming "${rename.from}" to "${rename.to}" changes only its case, and Calibre keeps one tag per name in any case: the tag changes on every Book that carries it, ${bookCount(rename.bookCount)} of Library ${preview.libraryId}, ${rename.outsideCount} of them outside the Selection.`,
  );

/**
 * Each value the change writes in the Library's spelling instead of the case asked for: Calibre keeps
 * one item per name in any case, so the asked case would rename the item on every Book (ADR-0039).
 */
const spellingLines = (preview: BulkUpdatePreview): string[] =>
  (preview.librarySpellings ?? []).map(
    ({ field, asked, written }) => `${field}: writes \`${written}\`, as the Library spells it (asked \`${asked}\`).`,
  );

/** The in-band Preview: each changing Book's tags, and how to apply it once the user says yes. */
export function formatBulkUpdatePreview(preview: BulkUpdatePreview, wrap: WrapMetadata): string {
  if (isSearchPreview(preview)) return formatSearchPreview(preview, wrap);
  return [
    `This is a preview, nothing changed yet: the ${touched(preview.books)} of ${bookCount(preview.books.length)} of Library ${preview.libraryId} would change.`,
    ...replaceLine(preview),
    ...reachLines(preview),
    ...spellingLines(preview),
    ...preview.books.map(previewLine),
    ...unchangedLine(preview.unchanged),
    ...notFoundLine(preview.libraryId, preview.notFound),
    ...fencedNames(preview.books, wrap),
    `Show this list to the user. Only after the user says yes, call calibre_update_books again with the same book_ids, ${CHANGE_PARAMETERS} and confirmation "${preview.confirmation}". It expires at ${preview.expiresAt}, and is refused if any of these Books changes first.`,
  ].join("\n");
}

/** A search's Preview: the query, the count, the first changing Books and the rest counted (ADR-0035). */
function formatSearchPreview(preview: SearchPreview, wrap: WrapMetadata): string {
  const changing = preview.books.length + preview.unlistedCount;
  return [
    `This is a preview, nothing changed yet: ${namedQuery(preview.query)} finds ${bookCount(preview.found)} of Library ${preview.libraryId}, and the ${touched(preview.books)} of ${bookCount(changing)} would change.`,
    ...replaceLine(preview),
    ...reachLines(preview),
    ...spellingLines(preview),
    ...preview.books.map(previewLine),
    ...unlistedLine(preview),
    unchangedCountLine(preview),
    ...fencedNames(preview.books, wrap),
    `Show this to the user. Only after the user says yes, call calibre_update_books again with the same query, ${CHANGE_PARAMETERS} and confirmation "${preview.confirmation}". It expires at ${preview.expiresAt}, and is refused if the query then finds other Books or any of them changes first.`,
  ].join("\n");
}

/** The form message the human answers: the changing Books by title, with links and their tags. */
export function formatBulkUpdateQuestion(preview: BulkUpdatePreview): string {
  if (isSearchPreview(preview)) {
    return [
      `Change the ${touched(preview.books)} of ${bookCount(preview.books.length + preview.unlistedCount)} that ${namedQuery(preview.query)} finds in Library ${preview.libraryId}?`,
      ...replaceLine(preview),
      ...reachLines(preview),
      ...spellingLines(preview),
      ...preview.books.map(questionLine),
      ...unlistedLine(preview),
      unchangedCountLine(preview),
    ].join("\n");
  }
  return idsQuestion(preview);
}

/** One changing Book of the form, by title, with its link. */
const questionLine = (book: ChangedBook): string => `- ${named(book)} (${book.link}): ${diff(book)}`;

function idsQuestion(preview: IdsPreview): string {
  return [
    `Change the ${touched(preview.books)} of ${bookCount(preview.books.length)} in Library ${preview.libraryId}?`,
    ...replaceLine(preview),
    ...reachLines(preview),
    ...spellingLines(preview),
    ...preview.books.map(questionLine),
    ...unchangedLine(preview.unchanged),
    ...notFoundLine(preview.libraryId, preview.notFound),
  ].join("\n");
}

/** One Book's line of an applied change: its outcome, what changes and why it failed. */
function outcomeLine(book: BookOutcome): string {
  const head = `- Book ${book.id}: ${book.outcome}`;
  switch (book.outcome) {
    case "unchanged":
      return `${head} (${book.link})`;
    case "applied":
      return `${head}, ${diff(book)} (${book.link})${book.confirmedByReRead ? `; Calibre's answer was lost, and a read afterwards showed the ${touched([book])}` : ""}`;
    case "not_attempted":
      return `${head}, would be ${diff(book)} (${book.link})`;
    case "failed":
    case "unconfirmed":
      return `${head} [${book.error.code}], ${diff(book)} (${book.link}): ${describeContentServerError(book.error)}`;
  }
}

const count = (books: readonly BookOutcome[], outcome: BookOutcome["outcome"]): number =>
  books.filter((book) => book.outcome === outcome).length;

/** Every outcome of an applied change, in the order the summary counts them. */
const OUTCOMES = ["applied", "unchanged", "failed", "unconfirmed", "not_attempted"] as const;

/** The counts of an applied change, then where it stopped and what to do about it. */
function summary(update: BulkUpdate): string[] {
  const { books } = update;
  const counts = OUTCOMES.flatMap((outcome) => {
    const n = count(books, outcome);
    return n > 0 ? [`${n} ${outcome}`] : [];
  });
  const lines = [
    `The ${touched(books)} of ${bookCount(books.length)} of Library ${update.libraryId} were updated: ${counts.join(", ")}.`,
  ];
  const stop = books.find((book) => book.outcome === "failed" || book.outcome === "unconfirmed");
  if (stop?.outcome === "unconfirmed") {
    lines.push(
      `Stopped at Book ${stop.id}, an Unconfirmed write: check its ${touched([stop])} in Calibre before calling again for it.`,
    );
  } else if (stop) lines.push(`Stopped at Book ${stop.id}, which Calibre did not write.`);
  return lines;
}

/** The ids to retry, and the call that does it. */
function retryLine(update: BulkUpdate): string[] {
  if (update.retryIds.length === 0) return [];
  const ids = `retry_ids: ${idList(update.retryIds)}.`;
  // A search runs again from the start: the Books written already are then unchanged.
  return update.query === undefined
    ? [`${ids} Call calibre_update_books with these as book_ids and the same ${CHANGE_PARAMETERS} for a new Preview.`]
    : [
        `${ids} Call calibre_update_books with the same query, ${CHANGE_PARAMETERS} for a new Preview: the Books written already are then unchanged.`,
      ];
}

const queryLine = (update: BulkUpdate): string[] =>
  update.query === undefined ? [] : [`The Books are the ones ${namedQuery(update.query)} found.`];

/** About 8K tokens at about 4 characters a token (ADR-0010). */
export const RESULT_BUDGET_CHARS = 32_000;

/** An applied change with each Book on its own line. */
function fullText(update: BulkUpdate, wrap: WrapMetadata): string {
  return [
    ...summary(update),
    ...queryLine(update),
    ...update.books.map(outcomeLine),
    ...notFoundLine(update.libraryId, update.notFound),
    ...fencedNames(update.books, wrap),
    ...retryLine(update),
  ].join("\n");
}

/** Whether an applied change is over the budget, so its text lists only the Books that failed. */
export const summarisesBulkUpdate = (update: BulkUpdate): boolean =>
  fullText(update, (text) => text).length > RESULT_BUDGET_CHARS;

const stopped = (book: BookOutcome): boolean => book.outcome === "failed" || book.outcome === "unconfirmed";

/** The Books an applied change lists one by one: all of them, or past the budget only the failed and Unconfirmed ones. */
export const listedBooks = (update: BulkUpdate, summarised = summarisesBulkUpdate(update)): BookOutcome[] =>
  summarised ? update.books.filter(stopped) : update.books;

/** The ids of the Books with `outcome`, as one line. */
function idsLine(update: BulkUpdate, outcome: BookOutcome["outcome"], label: string): string[] {
  const ids = update.books.filter((book) => book.outcome === outcome).map((book) => book.id);
  return ids.length > 0 ? [`${label}: Books ${idList(ids)}.`] : [];
}

/** An applied change over the budget: counts, the ids per outcome, and only the failed Books in full. */
function summarisedText(update: BulkUpdate, wrap: WrapMetadata): string {
  const listed = listedBooks(update, true);
  return [
    ...summary(update),
    ...queryLine(update),
    "Too many Books to list each one (summarised), so only a Book that failed is shown with its change.",
    ...idsLine(update, "applied", "Applied"),
    ...idsLine(update, "unchanged", "Unchanged"),
    ...idsLine(update, "not_attempted", "Not attempted"),
    ...listed.map(outcomeLine),
    ...notFoundLine(update.libraryId, update.notFound),
    ...(listed.length > 0 ? fencedNames(listed, wrap) : []),
    ...retryLine(update),
  ].join("\n");
}

/** An applied change: the counts, each Book's outcome (or, over the budget, the failed ones), and the ids to retry. */
export function formatBulkUpdate(update: BulkUpdate, wrap: WrapMetadata): string {
  return summarisesBulkUpdate(update) ? summarisedText(update, wrap) : fullText(update, wrap);
}

/** Every Book already is as the change would leave it: no Confirmation was asked. */
export function formatNothingToChange(nothing: NothingToChange): string {
  const books =
    nothing.query === undefined
      ? `Books ${idList(nothing.unchanged)} of Library ${nothing.libraryId}`
      : `the ${bookCount(nothing.unchanged.length)} ${namedQuery(nothing.query)} finds in Library ${nothing.libraryId} (${idList(nothing.unchanged)})`;
  return [
    `Nothing to change (nothing_to_change), so no confirmation is needed: ${books} already are as the change would leave them.`,
    ...notFoundLine(nothing.libraryId, nothing.notFound),
  ].join("\n");
}

/** The human said no: nothing changed, and the model should not ask again unprompted. */
export function formatBulkUpdateDeclined(declined: BulkUpdateDeclined): string {
  const books =
    declined.query === undefined
      ? `Books ${idList(declined.bookIds)} of Library ${declined.libraryId}`
      : `The Books ${namedQuery(declined.query)} finds in Library ${declined.libraryId}`;
  return `The user declined: nothing changed. ${books} stay as they were. Do not call again unless the user asks.`;
}

/** How a refused Confirmation names this tool. */
export const BULK_UPDATE_CALL: ConfirmedCall = {
  tool: "calibre_update_books",
  undone: "changed",
  callParams: `other book_ids, other ${CHANGE_PARAMETERS}, another query, or another Library`,
};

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
      return `The confirmation is for other book_ids, other add_tags, remove_tags, rename_tags, tags or other Fields, another query, or another Library than this call names. ${NEW_PREVIEW}`;
    case "books_changed": {
      if (error.found) return `${searchChanged(error.found)} ${NEW_PREVIEW}`;
      const parts = [
        ...(error.changed.length > 0 ? [`Books changed since the Preview: ${idList(error.changed)}`] : []),
        ...(error.gone.length > 0 ? [`Books no longer in the Library: ${idList(error.gone)}`] : []),
      ];
      return `${parts.join(". ")}. ${NEW_PREVIEW}`;
    }
  }
}

/** What a search's digest can name: how many Books it found then and now. */
function searchChanged({ previewed, now }: { previewed: number; now: number }): string {
  if (previewed === now) {
    return `The query still finds ${bookCount(now)}, but since the Preview one of them changed, or another Book took one's place.`;
  }
  return `The query now finds ${bookCount(now)}; the Preview found ${previewed}.`;
}

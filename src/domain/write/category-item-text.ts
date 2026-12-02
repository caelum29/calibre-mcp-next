// The text of a calibre_rename_category_item or calibre_remove_category_item result (#240): the in-band
// Preview, the form the human answers, the applied change and each failure with its next call. Every
// fact of structuredContent is in it too (ADR-0010); titles and authors are fenced. Pure.
import { UNTRUSTED_FENCE_LEGEND } from "../book-text/untrusted-fence.js";
import { describeContentServerError, type ContentServerError } from "../content-server/content-server-error.js";
import type { BulkBook } from "./bulk-update-report.js";
import type { ItemAction, ItemChangeInvalid } from "./category-item-change.js";
import {
  changesCase,
  type CategoryItemNotFound,
  type ItemChange,
  type ItemChangeApplied,
  type ItemChangeDeclined,
  type ItemChangePreview,
  type ItemChangeUnconfirmed,
  type ItemNothingToChange,
} from "./category-item-report.js";
import type { RefusedCall } from "./confirmation-text.js";
import type { WrapMetadata } from "./removal.js";

/** How a refused Confirmation names the call, per action. */
export const ITEM_CALLS: Record<ItemAction, RefusedCall> = {
  rename: {
    tool: "calibre_rename_category_item",
    undone: "renamed",
    callParams: "another field, item, new_name, query or Library",
  },
  remove: {
    tool: "calibre_remove_category_item",
    undone: "removed",
    callParams: "another field, item, query or Library",
  },
};

const PARAMETERS: Record<ItemAction, string> = {
  rename: "field, item, new_name and query",
  remove: "field, item and query",
};

const bookCount = (n: number): string => `${n} Book${n === 1 ? "" : "s"}`;

const itemOf = ({ field, item }: Pick<ItemChange, "field" | "item">): string => `the ${field} item "${item}"`;

/** `the tags item "Fiction" to "Novel" on`, or `the tags item "Fiction" from`: what a verb is followed by. */
const changeOf = (change: ItemChange): string =>
  change.newName === undefined ? `${itemOf(change)} from` : `${itemOf(change)} to "${change.newName}" on`;

const reachOf = ({ query }: ItemChange): string =>
  query === undefined ? "every Book that carries it" : `only the Books the query "${query}" finds`;

/** What a merge does to the two items. */
function mergeLines({ mergesInto, field, item, newName }: ItemChange, otherBooks: number): string[] {
  if (mergesInto === undefined) return [];
  const carry = `${bookCount(mergesInto)} already ${mergesInto === 1 ? "carries" : "carry"} "${newName}"`;
  // With Books outside the query the old item stays, and its link with it.
  const merge =
    otherBooks > 0
      ? `${carry}, so the changed Books join ${mergesInto === 1 ? "it" : "them"}; "${item}" and its link in Calibre stay.`
      : `${carry}, so this merges the two, and the link of "${item}" in Calibre is dropped.`;
  // Cache.rename_items: a Book merged into a series takes the next number there.
  return field === "series" ? [merge, "Calibre may give these Books new numbers in the series."] : [merge];
}

const caseLine = (ignoredQuery: string | undefined): string =>
  ignoredQuery === undefined
    ? "Only the case changes, which Calibre does on every Book that carries the item."
    : `Only the case changes, which Calibre does on every Book that carries the item: the query does not limit it ("${ignoredQuery}").`;

/** What the human should know besides the count: who keeps the item, a merge, a change of case, a remove. */
function effectLines(preview: ItemChangePreview): string[] {
  const { change, otherBookCount: others } = preview;
  const lines = [
    `It reaches ${reachOf(change)}; ${others} other Book${others === 1 ? " keeps" : "s keep"} it.`,
    ...mergeLines(change, others),
  ];
  if (changesCase(change)) lines.push(caseLine(preview.ignoredQuery));
  if (change.action === "remove") {
    lines.push("The Books stay, but the item goes: Calibre's trash cannot bring it back.");
  }
  if (!preview.changedSincePreview) return lines;
  return ["Other Books carry the item now than in the last Preview, so nothing was written yet.", ...lines];
}

const named = ({ id, title, authors }: BulkBook): string =>
  `Book ${id}: ${title}${authors.length > 0 ? `, by ${authors.join(", ")}` : ""}`;

function unlistedLine(preview: ItemChangePreview): string[] {
  const unlisted = preview.bookCount - preview.books.length;
  return unlisted > 0 ? [`- and ${unlisted} more Book${unlisted === 1 ? "" : "s"}.`] : [];
}

/** The in-band Preview: what would change, and how to apply it once the user says yes. */
export function formatItemPreview(preview: ItemChangePreview, wrap: WrapMetadata): string {
  const { change } = preview;
  const verb = change.action === "rename" ? "Rename" : "Remove";
  return [
    `This is a preview, nothing changed yet. ${verb} ${changeOf(change)} ${bookCount(preview.bookCount)} of Library ${change.libraryId}.`,
    ...effectLines(preview),
    ...preview.books.map((book) => `- Book ${book.id}: ${book.link}`),
    ...unlistedLine(preview),
    `${UNTRUSTED_FENCE_LEGEND} Titles and authors as Calibre stores them:`,
    wrap(preview.books.map(named).join("\n")),
    `Show this to the user. Only after the user says yes, call ${ITEM_CALLS[change.action].tool} again with the same ${PARAMETERS[change.action]} and confirmation "${preview.confirmation}". It expires at ${preview.expiresAt}; if other Books carry the item by then, nothing is written and you get a new Preview.`,
  ].join("\n");
}

/** The form message the human answers: the change, what it means, and the first Books by title. */
export function formatItemQuestion(preview: ItemChangePreview): string {
  const { change } = preview;
  const verb = change.action === "rename" ? "Rename" : "Remove";
  return [
    `${verb} ${changeOf(change)} ${bookCount(preview.bookCount)} of Library ${change.libraryId}?`,
    ...effectLines(preview),
    ...preview.books.map((book) => `- ${named(book)} (${book.link})`),
    ...unlistedLine(preview),
  ].join("\n");
}

/** A change Calibre applied; a remove names the Books, so they can be given the item back. */
export function formatItemApplied(applied: ItemChangeApplied): string {
  const { change, bookIds } = applied;
  const verb = change.action === "rename" ? "Renamed" : "Removed";
  const limit = change.query === undefined ? "" : `, among the ones the query "${change.query}" finds`;
  const lines = [`${verb} ${changeOf(change)} ${bookCount(applied.bookCount)} of Library ${change.libraryId}${limit}.`];
  if (change.mergesInto !== undefined) {
    lines.push(`Before it, ${bookCount(change.mergesInto)} carried "${change.newName}".`);
  }
  if (change.action === "remove") {
    lines.push(
      `Books that lost it: ${bookIds.join(", ")}. To give it back, set it on these book_ids with calibre_update_books.`,
    );
  }
  // The window between the search and the write is accepted (ADR-0037), so it is said, not refused.
  if (applied.bookCount !== bookIds.length) {
    lines.push(
      `Calibre reports ${applied.bookCount} Books changed, not the ${bookIds.length} listed: a Book gained or lost the item just before the change.`,
    );
  }
  if (applied.confirmedByReRead) lines.push("Calibre's answer was lost; a read afterwards found the item changed.");
  lines.push(`Outcome: ${verb.toLowerCase()}.`);
  return lines.join("\n");
}

/** The item already has the new name: nothing was asked or written. */
export const formatItemNothingToChange = ({ change }: ItemNothingToChange): string =>
  `Nothing to change (nothing_to_change), so no confirmation is needed: ${itemOf(change)} of Library ${change.libraryId} already has that name. 0 Books changed.`;

/** The human said no: nothing changed, and the model should not ask again unprompted. */
export function formatItemDeclined({ libraryId, plan }: ItemChangeDeclined): string {
  const to = plan.newName === undefined ? "" : ` (asked: rename to "${plan.newName}")`;
  const limit = plan.query === undefined ? "" : ` (query: "${plan.query}")`;
  return `The user declined: 0 Books changed. The ${plan.field} item "${plan.item}" of Library ${libraryId} stays as it was${to}${limit}. Do not call again unless the user asks.`;
}

/** No Book the call reaches carries the item. */
export function describeItemNotFound(error: CategoryItemNotFound & { libraryId: string }): string {
  const item = `the ${error.field} item "${error.item}"`;
  if (error.elsewhere > 0) {
    return `In Library ${error.libraryId}, ${bookCount(error.elsewhere)} ${error.elsewhere === 1 ? "carries" : "carry"} ${item}, but the query finds none of them. Check the query with calibre_find_books, or leave it out to change every Book.`;
  }
  return `No Book of Library ${error.libraryId} carries ${item}. Find a Book that has it with calibre_find_books, and pass the name as that Book has it.`;
}

/** Why a call was refused before anything was written, and the next call. */
export function describeItemInvalid(error: ItemChangeInvalid): string {
  switch (error.reason) {
    case "empty_item":
      return "item is empty. Pass the current name of the tag, series, publisher or custom column value.";
    case "empty_new_name":
      return "new_name is empty. Pass the new name; to take the item off its Books, use calibre_remove_category_item.";
    case "separator_in_new_name":
      return `new_name "${error.newName}" holds "${error.separator}", which separates the values of ${error.field}, so Calibre would split it into several items. Pass one name without it; to give Books several, use calibre_update_books.`;
    case "unsupported_field": {
      const author = error.field === "authors" ? " Change an author Book by Book with calibre_update_book." : "";
      return `The items of the field "${error.field}" cannot be changed here. The Library's fields that can: ${error.supported.join(", ")}.${author}`;
    }
  }
}

/** A change of unknown outcome: the read afterwards did not find it applied, or failed. */
export function describeItemUnconfirmed({ change, bookCount: count, url, status }: ItemChangeUnconfirmed): string {
  const answer = status === undefined ? "sent no answer" : `answered HTTP ${status}`;
  return `The Content Server at ${url} ${answer} to the change of ${itemOf(change)} on ${bookCount(count)}, and a read afterwards did not find it applied. Check which Books carry the item with calibre_find_books before calling again.`;
}

/** A Calibre without the `items` command, and the tool that works without it (ADR-0037). */
export function describeTooOldForItems(error: Extract<ContentServerError, { code: "calibre_too_old" }>): string {
  return `${describeContentServerError(error)} Until then, change the Books themselves with calibre_update_books, up to 500 per query.`;
}

// What one Category item call did (#240, ADR-0037): the Preview with its Confirmation, the applied
// rename or remove, the rename that had nothing to change, the human's no, and the failures only these
// tools have. One report type for both tools; a remove's report also names the Books. Pure.
import type { BookVersion } from "../book/book.js";
import { webUiLink } from "../book/book-details.js";
import { escapeRegexParens } from "../book/search-expression.js";
import type { ContentServerError } from "../content-server/content-server-error.js";
import type { CategoryField } from "../library/category-item.js";
import type { AuthorRename } from "./author-rename.js";
import type { BulkBook } from "./bulk-update-report.js";
import type { CategoryItemChange, ItemChangePlan } from "./category-item-change.js";
import { sameItemName } from "./field-values.js";

/** How many of the Books that carry the item a Preview lists one by one (ADR-0037). */
export const LISTED_BOOKS = 20;

/** One change in one Library, every name as the Library spells it or as it is to be written. */
export interface ItemChange extends CategoryItemChange {
  libraryId: string;
  /** The call's query, when `query`, the one Calibre gets, had to differ from it (ADR-0042). */
  writtenQuery?: string;
  /** How many Books already carry the new name: the rename merges the two items; absent when it does not. */
  mergesInto?: number;
}

/** What the change would do, shown before anything changes, with the Confirmation that applies it. */
export interface ItemChangePreview {
  outcome: "preview";
  change: ItemChange;
  /** How many Books the change reaches. */
  bookCount: number;
  /** The first of them, up to LISTED_BOOKS. */
  books: BulkBook[];
  /** Books that carry the item and keep it, outside the query. */
  otherBookCount: number;
  /** The query a change of case ignores: Calibre keeps one item per name in any case. */
  ignoredQuery?: string;
  /** What renaming an author does beyond a tag rename (#276); absent for any other Field. */
  authorRename?: AuthorRenamePreview;
  /** A Confirmation came for another set of Books, so this is a new Preview. */
  changedSincePreview: boolean;
  /** The Search hints of the query (#639); absent when there are none. */
  hints?: string[];
  /** The signed Confirmation token of this Preview. */
  confirmation: string;
  /** ISO time from which the Confirmation is refused. */
  expiresAt: string;
}

/** An author rename's effects, with the web UI link of the first Book that moves. */
export interface AuthorRenamePreview extends AuthorRename {
  firstMovedLink?: string;
}

/** A change Calibre applied. */
export interface ItemChangeApplied {
  outcome: "applied";
  change: ItemChange;
  /** How many Books Calibre says it changed; the Books found when its answer was lost. */
  bookCount: number;
  /** The Books that carried the item when the change was sent (#240, decision 11). */
  bookIds: number[];
  /** The answer was lost, and a read afterwards found the item changed (ADR-0027). */
  confirmedByReRead: boolean;
}

/** The item already has the new name: no Confirmation is asked. */
export interface ItemNothingToChange {
  outcome: "nothing_to_change";
  change: ItemChange;
}

/** The human said no to the Preview: nothing changed. The item is as the call named it. */
export interface ItemChangeDeclined {
  outcome: "declined";
  libraryId: string;
  plan: ItemChangePlan;
}

/** What one Category item call did. */
export type ItemChangeReport = ItemChangePreview | ItemChangeApplied | ItemNothingToChange | ItemChangeDeclined;

/** No Book the call reaches carries the item; `elsewhere` counts the ones its query leaves out. */
export interface CategoryItemNotFound {
  code: "category_item_not_found";
  field: string;
  item: string;
  elsewhere: number;
  /** The Search hints of a query that finds none of the item's Books (#639); absent when there are none. */
  hints?: string[];
}

/** A change sent with no answer, or answered 5xx, that one read did not confirm (ADR-0027). */
export type ItemChangeUnconfirmed = Extract<ContentServerError, { code: "write_unconfirmed" }> & {
  change: ItemChange;
  /** How many Books the change was to reach. */
  bookCount: number;
};

/** One name as the Library holds it, as the CategoryItems port answers. */
interface ItemFound {
  spelling: string | undefined;
  bookCount: number;
}

/** What the Library holds of the item and of a rename's new name. */
interface LookedUp {
  item: ItemFound;
  /** The new name's own item; absent for a remove and for a change of case. */
  target?: ItemFound | undefined;
}

/** Whether a rename gives the item its own name in another case, so every Book that carries it changes. */
export const changesCase = ({ item, newName }: Pick<ItemChangePlan, "item" | "newName">): boolean =>
  newName !== undefined && sameItemName(item, newName);

/** The change of `plan` as it is written: each name in the Library's spelling (ADR-0039). */
export function itemChangeOf(
  libraryId: string,
  plan: ItemChangePlan & { field: CategoryField },
  { item, target }: LookedUp,
): ItemChange {
  const { action, field, query } = plan;
  // A merge keeps the Library's spelling of the new name: another case would rename that item on every Book.
  const newName = target?.spelling ?? plan.newName;
  return {
    libraryId,
    action,
    field,
    item: item.spelling ?? plan.item,
    ...(newName !== undefined && { newName }),
    // Calibre changes the case on every Book whatever the search, so the search is not sent and its count is true.
    ...(query !== undefined && !changesCase(plan) && sentQueryFields(query)),
    ...(target && target.bookCount > 0 && { mergesInto: target.bookCount }),
  };
}

/** The query as Calibre gets it: a regex keeps the backslash Calibre's parser would take from \( and \). */
function sentQueryFields(written: string): Pick<ItemChange, "query" | "writtenQuery"> {
  const query = escapeRegexParens(written);
  return { query, ...(query !== written && { writtenQuery: written }) };
}

/** The query as the call wrote it: what a result names. */
export const writtenQueryOf = ({ query, writtenQuery }: ItemChange): string | undefined => writtenQuery ?? query;

/** The change as the write port takes it. */
export function itemsCommandOf({ action, field, item, newName, query }: ItemChange): CategoryItemChange {
  return { action, field, item, ...(newName !== undefined && { newName }), ...(query !== undefined && { query }) };
}

/** What the read after a lost answer found: the item's spelling after a change of case, else the Books that still carry it. */
export type ItemReRead = { spelling: string | undefined } | { carriers: number };

/** Whether that read shows the change as asked (ADR-0027). */
export const isItemChanged = ({ newName }: ItemChange, read: ItemReRead): boolean =>
  "carriers" in read ? read.carriers === 0 : read.spelling === newName;

/** One listed Book, with its page in Calibre's web UI (ADR-0003 point 5). */
export const listedBook = (serverUrl: string, libraryId: string, { id, title, authors }: BookVersion): BulkBook => ({
  id,
  title,
  authors,
  link: webUiLink(serverUrl, libraryId, id),
});

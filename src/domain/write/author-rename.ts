// What renaming an author with Calibre's `items` does beyond a tag rename (#276, docs/research/
// write-path.md §7): a Book's folder and Format files move when its first author changes, a merge on a
// Book that carries both names reorders its authors, and the author's own sort is computed or kept. Pure.
import { LISTED_BOOKS } from "./category-item-report.js";
import { sameItemName } from "./field-values.js";

/** A Book that carries the author, as the Book summaries give it. */
export interface AuthorCarrier {
  id: number;
  authors: readonly string[];
}

/** A Book that carried both names of a merge, with its authors after it. */
export interface ReorderedBook {
  id: number;
  authors: string[];
}

/** The author-only effects of one rename, shown in its Preview. */
export interface AuthorRename {
  /** Books whose first author changes: Calibre moves their folder and renames their Format files. */
  movedBookCount: number;
  /** The first of them, in Calibre's order; absent when none moves. */
  firstMovedId?: number;
  /** The own sort (Manage authors) of the author the Books end up with: computed from its name, or the merge target's, kept. */
  ownSort: "computed" | "kept";
  /** The Books that carried both names, up to LISTED_BOOKS. */
  reordered: ReorderedBook[];
  /** How many Books carried both names. */
  reorderedCount: number;
}

/** One rename of an author: its name, the new one, and how many Books carry the new one already. */
export interface AuthorRenameChange {
  item: string;
  newName: string;
  mergesInto?: number | undefined;
  /** A query leaves other Books ({@link leavesOtherBooks}): a merge's author order there was not recorded; a plain rename reorders nothing. */
  orderUnrecorded?: boolean | undefined;
  /** A query leaves other Books ({@link leavesOtherBooks}): Calibre writes the found ones through set_field (#370). */
  split?: boolean | undefined;
}

/**
 * Whether a query leaves Books with the author: Calibre then writes the found ones through set_field, not
 * rename_items, so the author is split, and a merge's author order there was not recorded (#276).
 */
export const leavesOtherBooks = (query: string | undefined, otherBookCount: number): boolean =>
  query !== undefined && otherBookCount > 0;

/** Whether `change` renames an author, so its Preview reads every Book's authors (#276). */
export const isAuthorRename = <C extends { field: string; newName?: string | undefined }>(
  change: C,
): change is C & { field: "authors"; newName: string } => change.field === "authors" && change.newName !== undefined;

/** A Book's authors after the rename: the new name takes the old one's place, and its own place is dropped. */
export function authorsAfter(
  authors: readonly string[],
  { item, newName }: Pick<AuthorRenameChange, "item" | "newName" | "split">,
): string[] {
  // ManyToManyTable.rename_item: [Abelson, Sussman G., Sussman J.] with Sussman J. into Abelson is [Sussman G., Abelson].
  return authors.flatMap((name) => {
    if (sameItemName(name, item)) return [newName];
    return sameItemName(name, newName) ? [] : [name];
  });
}

/** Whether a Book carries the merge target beside the author: its author order changes. */
const carriesBoth = ({ authors }: AuthorCarrier, { item, newName }: AuthorRenameChange): boolean =>
  !sameItemName(item, newName) && authors.some((name) => sameItemName(name, newName));

/** The author-only effects of `change` on the Books that carry the author, in Calibre's order. */
export function authorRenameOf(change: AuthorRenameChange, carriers: readonly AuthorCarrier[]): AuthorRename {
  const both = carriers.filter((book) => carriesBoth(book, change));
  const bothIds = new Set(both.map(({ id }) => id));
  // Without a recorded order, a Book that carries both names may or may not move: only certain moves count.
  const settled = change.orderUnrecorded ? carriers.filter(({ id }) => !bothIds.has(id)) : carriers;
  // A Book's folder is named after its first author, so only a new first author moves it.
  const moved = settled.filter(({ authors }) => authorsAfter(authors, change)[0] !== authors[0]);
  const reordered = change.orderUnrecorded
    ? []
    : both.map(({ id, authors }) => ({ id, authors: authorsAfter(authors, change) }));
  const [first] = moved;
  return {
    movedBookCount: moved.length,
    ...(first && { firstMovedId: first.id }),
    // A merge keeps the target's sort and link; a new name, or a new case, gets the sort Calibre computes.
    ownSort: change.mergesInto === undefined ? "computed" : "kept",
    reordered: reordered.slice(0, LISTED_BOOKS),
    reorderedCount: both.length,
  };
}

// What renaming an author with Calibre's `items` does beyond a tag rename (#276, docs/research/
// write-path.md §7): a Book's folder and Format files move when its first author changes, a merge on a
// Book that carries both names reorders its authors, and the author's own sort is computed or kept. Pure.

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
}

/** A Book's authors after the rename. */
export function authorsAfter(
  _authors: readonly string[],
  _change: Pick<AuthorRenameChange, "item" | "newName">,
): string[] {
  throw new Error("not implemented");
}

/** The author-only effects of `change` on the Books that carry the author, in Calibre's order. */
export function authorRenameOf(_change: AuthorRenameChange, _carriers: readonly AuthorCarrier[]): AuthorRename {
  throw new Error("not implemented");
}

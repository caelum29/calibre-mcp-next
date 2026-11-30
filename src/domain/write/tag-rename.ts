// rename_tags of calibre_update_books (#245): the tags a change spells as the Library does, and the
// reach of a change of case, which Calibre applies to every Book since it keeps one tag per name in
// any case (#245 recording, old #332). Pure.
import type { BookVersion } from "../book/book.js";
import type { CaseRename } from "./bulk-update-report.js";
import { sameItemName } from "./field-values.js";
import type { TagChange, TagRename } from "./tag-ops.js";

/** The tags whose Library spelling the change takes: each added tag, and each `to` of another tag. */
export const tagsToSpell = (change: TagChange): string[] => [
  ...change.addTags,
  // A change of case keeps the caller's `to`: that spelling is the point of the rename.
  ...change.renameTags.filter(({ from, to }) => !sameItemName(from, to)).map(({ to }) => to),
];

/** The change with each tag of {@link tagsToSpell} in the Library's spelling, `spellings` mapping one to the other. */
export function inLibrarySpelling(change: TagChange, spellings: ReadonlyMap<string, string>): TagChange {
  const spell = (tag: string): string => spellings.get(tag) ?? tag;
  return {
    renameTags: change.renameTags.map(({ from, to }) => ({ from, to: spell(to) })),
    addTags: change.addTags.map(spell),
    removeTags: change.removeTags,
    // A whole tag list is written as given, a change of case included: Artem chose that it renames
    // the tag on every Book that carries it (#246).
    ...(change.replaceTags !== undefined && { replaceTags: change.replaceTags }),
  };
}

const carries = (book: BookVersion, tag: string): boolean => book.tags.some((own) => sameItemName(own, tag));

/** Whether a change of case changes a Book of `books`; not when the Library already spells it as `to`. */
export const changesCase = (books: readonly BookVersion[], { from, to }: TagRename): boolean =>
  books.some((book) => book.tags.some((tag) => sameItemName(tag, from) && tag !== to));

/** A change of case's reach: the `bookCount` Books that carry the tag, and those outside `books`. */
export function caseRenameReach(books: readonly BookVersion[], rename: TagRename, bookCount: number): CaseRename {
  const inSelection = books.filter((book) => carries(book, rename.from)).length;
  return { from: rename.from, to: rename.to, bookCount, outsideCount: Math.max(0, bookCount - inSelection) };
}

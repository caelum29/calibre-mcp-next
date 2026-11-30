// rename_tags of calibre_update_books (#245): which renames take the Library's spelling of `to`, the
// change with those spellings in place, and the reach of a change of case. Calibre keeps one tag per
// name in any case, so a change of case set on one Book renames the tag on every Book (the #245
// recording, old #332). Pure.
import type { BookVersion } from "../book/book.js";
import type { TagOperations } from "./bulk-update.js";
import type { CaseRename } from "./bulk-update-report.js";
import { sameItemName } from "./field-values.js";
import type { TagChange, TagRename } from "./tag-ops.js";

/** The renames whose `to` is another tag than `from`: each takes the Library's spelling of `to`. */
export const renamesToSpell = (renames: readonly TagRename[]): TagRename[] =>
  // A change of case keeps the caller's `to`: that spelling is the point of the rename.
  renames.filter(({ from, to }) => !sameItemName(from, to));

/**
 * The change with each added tag and each `to` of {@link renamesToSpell} in the Library's spelling.
 * `spelled` holds the added tags' spellings, then the `to` spellings, in that order.
 */
export function respelled(change: TagOperations, spelled: readonly string[]): TagChange {
  const toSpell = renamesToSpell(change.renameTags);
  const tos = spelled.slice(change.addTags.length);
  const renameTags = change.renameTags.map((rename) => ({
    from: rename.from,
    // A rename not to spell is at -1, where `tos` has nothing: it keeps its `to`.
    to: tos[toSpell.indexOf(rename)] ?? rename.to,
  }));
  return { renameTags, addTags: spelled.slice(0, change.addTags.length), removeTags: change.removeTags };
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

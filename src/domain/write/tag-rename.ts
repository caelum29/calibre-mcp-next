// rename_tags of calibre_update_books (#245): the reach of a change of case, which Calibre applies to
// every Book since it keeps one tag per name in any case (#245 recording, old #332). Pure. The Library
// spelling of the other values is library-spelling.ts's (ADR-0039).
import type { BookVersion } from "../book/book.js";
import type { CaseRename } from "./bulk-update-report.js";
import { sameItemName } from "./field-values.js";
import type { TagRename } from "./tag-ops.js";

const carries = (book: BookVersion, tag: string): boolean => book.tags.some((own) => sameItemName(own, tag));

/** Whether a change of case changes a Book of `books`; not when the Library already spells it as `to`. */
export const changesCase = (books: readonly BookVersion[], { from, to }: TagRename): boolean =>
  books.some((book) => book.tags.some((tag) => sameItemName(tag, from) && tag !== to));

/** A change of case's reach: the `bookCount` Books that carry the tag, and those outside `books`. */
export function caseRenameReach(books: readonly BookVersion[], rename: TagRename, bookCount: number): CaseRename {
  const inSelection = books.filter((book) => carries(book, rename.from)).length;
  return { from: rename.from, to: rename.to, bookCount, outsideCount: Math.max(0, bookCount - inSelection) };
}

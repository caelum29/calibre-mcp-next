// Tag add/remove merge for calibre_update_books, ported from the Old server's src/domain/tag-ops.ts
// (#321, ADR-0017): new = (existing ∪ add) \ remove, compared case-insensitively like Calibre's tag
// items, so a merge never duplicates or misses a tag that differs only in case. Pure.
import { sameItemName } from "./field-values.js";

/** One book's merged tag list plus the tags it gained (as given) and lost (as the Book spelled them). */
export interface TagMerge {
  tags: string[];
  added: string[];
  removed: string[];
}

const has = (list: readonly string[], t: string): boolean => list.some((x) => sameItemName(x, t));

/**
 * Merge `add` into and drop `remove` from a book's `existing` tags. Existing spellings and
 * order are kept, new tags are appended; a tag in both `add` and `remove` ends up removed.
 */
export function mergeTags(existing: readonly string[], add: readonly string[], remove: readonly string[]): TagMerge {
  const tags = existing.filter((t) => !has(remove, t));
  const removed = existing.filter((t) => has(remove, t));
  const added: string[] = [];
  for (const t of add) {
    if (has(remove, t) || has(tags, t)) continue;
    tags.push(t);
    added.push(t);
  }
  return { tags, added, removed };
}

/** One rename of rename_tags: the tag `from`, in any case, becomes `to` (#245). */
export interface TagRename {
  from: string;
  to: string;
}

/** A Book's tags after `renameTags`, then `removeTags`, then `addTags` (#245). */
export function changeTags(
  _existing: readonly string[],
  _change: { renameTags: readonly TagRename[]; addTags: readonly string[]; removeTags: readonly string[] },
): TagMerge {
  throw new Error("not implemented");
}

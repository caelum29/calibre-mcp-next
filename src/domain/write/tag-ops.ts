// Tag merge for calibre_update_books, ported from the Old server's src/domain/tag-ops.ts (#321,
// ADR-0017): renames in place (#245), then new = (existing ∪ add) \ remove, compared case-insensitively
// like Calibre's tag items, so no tag that differs only in case is duplicated or missed. Pure.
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

/** The tag operations of one call, as one Book's tags take them (#245). */
export interface TagChange {
  renameTags: readonly TagRename[];
  addTags: readonly string[];
  removeTags: readonly string[];
  /** The whole tag list each Book gets (calibre_update_books' `tags`, #246); absent = the Book's own, changed. */
  replaceTags?: readonly string[] | undefined;
}

/** Each tag a rename names replaced in its place; a Book that already carries `to` keeps it once. */
function renameInPlace(existing: readonly string[], renames: readonly TagRename[]): TagMerge {
  const tags: string[] = [];
  const added: string[] = [];
  const removed: string[] = [];
  for (const tag of existing) {
    const rename = renames.find((r) => sameItemName(r.from, tag));
    if (!rename || tag === rename.to) {
      tags.push(tag);
      continue;
    }
    removed.push(tag);
    if (existing.some((other) => other !== tag && sameItemName(other, rename.to))) continue;
    tags.push(rename.to);
    added.push(rename.to);
  }
  return { tags, added, removed };
}

/**
 * The whole list `tags` in place of `existing`: what it adds and what it drops, spelled exactly, so a
 * tag in another case is a change (Calibre then renames it Library-wide, as Artem chose for #246).
 */
function replaceTagList(existing: readonly string[], tags: readonly string[]): TagMerge {
  return {
    tags: [...tags],
    added: tags.filter((t) => !existing.includes(t)),
    removed: existing.filter((t) => !tags.includes(t)),
  };
}

/**
 * A Book's tags after `renameTags`, then `removeTags`, then `addTags`, compared case-insensitively
 * (#245), or its whole list replaced by `replaceTags` (#246). A rename names what it added and
 * removed like the merge does, so a Preview shows its diff.
 */
export function changeTags(existing: readonly string[], change: TagChange): TagMerge {
  if (change.replaceTags !== undefined) return replaceTagList(existing, change.replaceTags);
  const renamed = renameInPlace(existing, change.renameTags);
  const merged = mergeTags(renamed.tags, change.addTags, change.removeTags);
  return {
    tags: merged.tags,
    added: [...renamed.added, ...merged.added],
    removed: [...renamed.removed, ...merged.removed],
  };
}

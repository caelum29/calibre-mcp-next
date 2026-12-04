// The Preview lines of an author rename (#276, docs/research/write-path.md §7): which Book folders move,
// that author_sort is computed again, what happens to the author's own sort and link, the new author
// order of a Book that carried both names (or that it may change, where it was not recorded), and a split.
// Author names of a Book are fenced (#117). Pure.
import { leavesOtherBooks } from "./author-rename.js";
import type { AuthorRenamePreview, ItemChangePreview } from "./category-item-report.js";
import { bookCount, type WrapMetadata } from "./report-lines.js";

/** `1 Book carries` or `2 found Books get`: a count of Books, an optional word for them, and a verb that agrees. */
const booksThat = (n: number, verbs: { one: string; many: string }, which?: string): string =>
  `${n} ${which === undefined ? "" : `${which} `}Book${n === 1 ? ` ${verbs.one}` : `s ${verbs.many}`}`;

/** A query that finds only some of the author's Books: they get the new name, the others keep the old one. */
const isSplit = ({ change, otherBookCount }: ItemChangePreview): boolean =>
  leavesOtherBooks(change.query, otherBookCount);

/** Which Books move on disk: Calibre names a Book's folder and Format files after its first author. */
function movedLine({ movedBookCount, firstMovedId, firstMovedLink }: AuthorRenamePreview): string {
  if (movedBookCount === 0) return "no Book's folder or Format files move: no Book's first author changes.";
  const link = firstMovedLink === undefined ? "" : ` (${firstMovedLink})`;
  return `Calibre moves the folder and renames the Format files of ${bookCount(movedBookCount)}, whose first author changes; the first is Book ${firstMovedId}${link}.`;
}

/** The moved line; beside Books whose author order was not recorded, it counts only the others. */
function movedLines(preview: ItemChangePreview, rename: AuthorRenamePreview): string {
  const line = movedLine(rename);
  if (isSplit(preview) && rename.reorderedCount > 0) return `Besides the Books that carry both names, ${line}`;
  return `${line.charAt(0).toUpperCase()}${line.slice(1)}`;
}

/** What happens to the author's own sort and link (Manage authors), as the #360 recordings found it. */
function ownSortLine(preview: ItemChangePreview, { ownSort }: AuthorRenamePreview): string {
  const { item, newName } = preview.change;
  if (ownSort === "kept") {
    return `The own sort and link of "${newName}" in Calibre (Manage authors) are kept.`;
  }
  // Calibre writes a split through set_field: the new author is made, and the old one stays as it was.
  if (isSplit(preview)) {
    return `"${newName}" is a new author with a computed sort; "${item}" keeps its own sort and link.`;
  }
  return `Calibre resets the author's own sort (Manage authors) to the one computed for "${newName}"; its link stays.`;
}

/** The new author order of each Book that carried both names. */
function reorderedLines(
  preview: ItemChangePreview,
  { reordered, reorderedCount: count }: AuthorRenamePreview,
  wrap: WrapMetadata,
): string[] {
  if (count === 0) return [];
  const { item, newName } = preview.change;
  const carry = booksThat(count, { one: "carries", many: "carry" });
  // A query that leaves other Books makes Calibre write the found ones through set_field, not recorded (#276).
  if (isSplit(preview)) {
    return [
      `${carry} both names. The query leaves "${item}" on other Books, so Calibre writes these another way, whose author order was not recorded: their author order, and with it their folder, may change.`,
    ];
  }
  const unlisted = count - reordered.length;
  return [
    `${carry} both names, so "${newName}" takes the place of "${item}" and the authors become:`,
    wrap(reordered.map(({ id, authors }) => `Book ${id}: ${authors.join(", ")}`).join("\n")),
    ...(unlisted > 0 ? [`- and ${unlisted} more Book${unlisted === 1 ? "" : "s"}.`] : []),
  ];
}

/** The split: a query that finds only some of the author's Books leaves the others with the old name. */
function splitLines(preview: ItemChangePreview): string[] {
  if (!isSplit(preview)) return [];
  const found = booksThat(preview.bookCount, { one: "gets", many: "get" }, "found");
  const others = booksThat(preview.otherBookCount, { one: "keeps", many: "keep" }, "other");
  return [`The author is split: ${found} the new name, ${others} the old one.`];
}

/** What renaming an author does beyond a tag rename; no line for any other Field. */
export function authorLines(preview: ItemChangePreview, wrap: WrapMetadata): string[] {
  const { authorRename } = preview;
  if (authorRename === undefined) return [];
  return [
    ...splitLines(preview),
    movedLines(preview, authorRename),
    "Calibre computes author_sort again for each Book it changes, so a hand-set author_sort is lost.",
    ownSortLine(preview, authorRename),
    ...reorderedLines(preview, authorRename, wrap),
  ];
}

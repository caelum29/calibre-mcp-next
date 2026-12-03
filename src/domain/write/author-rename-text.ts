// The Preview lines of an author rename (#276, docs/research/write-path.md §7): which Book folders move,
// that author_sort is computed again, what happens to the author's own sort and link, the new author
// order of a Book that carried both names, and a split. Author names of a Book are fenced (#117). Pure.
import type { AuthorRenamePreview, ItemChangePreview } from "./category-item-report.js";
import { bookCount, type WrapMetadata } from "./report-lines.js";

/** Which Books move on disk: Calibre names a Book's folder and Format files after its first author. */
function movedLine({ movedBookCount, firstMovedId, firstMovedLink }: AuthorRenamePreview): string {
  if (movedBookCount === 0) return "No Book's folder or Format files move: no Book's first author changes.";
  const link = firstMovedLink === undefined ? "" : ` (${firstMovedLink})`;
  return `Calibre moves the folder and renames the Format files of ${bookCount(movedBookCount)}, whose first author changes; the first is Book ${firstMovedId}${link}.`;
}

/** What happens to the author's own sort and link (Manage authors), as the #360 recordings found it. */
function ownSortLine({ change, otherBookCount }: ItemChangePreview, { ownSort }: AuthorRenamePreview): string {
  const { item, newName } = change;
  if (ownSort === "kept") {
    return `The own sort and link of "${newName}" in Calibre (Manage authors) are kept.`;
  }
  // Calibre writes a split through set_field: the new author is made, and the old one stays as it was.
  if (change.query !== undefined && otherBookCount > 0) {
    return `"${newName}" is a new author with a computed sort; "${item}" keeps its own sort and link.`;
  }
  return `Calibre resets the author's own sort (Manage authors) to the one computed for "${newName}"; its link stays.`;
}

/** The new author order of each Book that carried both names. */
function reorderedLines(
  { item, newName }: ItemChangePreview["change"],
  { reordered, reorderedCount: count }: AuthorRenamePreview,
  wrap: WrapMetadata,
): string[] {
  if (count === 0) return [];
  const unlisted = count - reordered.length;
  return [
    `${bookCount(count)} ${count === 1 ? "carries" : "carry"} both names, so "${newName}" takes the place of "${item}" and the authors become:`,
    wrap(reordered.map(({ id, authors }) => `Book ${id}: ${authors.join(", ")}`).join("\n")),
    ...(unlisted > 0 ? [`- and ${unlisted} more Book${unlisted === 1 ? "" : "s"}.`] : []),
  ];
}

/** The split: a query that finds only some of the author's Books leaves the others with the old name. */
function splitLines({ change, bookCount: found, otherBookCount: others }: ItemChangePreview): string[] {
  if (change.query === undefined || others === 0) return [];
  const gets = found === 1 ? "gets" : "get";
  const keeps = others === 1 ? "keeps" : "keep";
  return [
    `The author is split: ${found} found Book${found === 1 ? "" : "s"} ${gets} the new name, ${others} other Book${others === 1 ? "" : "s"} ${keeps} the old one.`,
  ];
}

/** What renaming an author does beyond a tag rename; no line for any other Field. */
export function authorLines(preview: ItemChangePreview, wrap: WrapMetadata): string[] {
  const { authorRename } = preview;
  if (authorRename === undefined) return [];
  return [
    ...splitLines(preview),
    movedLine(authorRename),
    "Calibre computes author_sort again for each Book it changes, so a hand-set author_sort is lost.",
    ownSortLine(preview, authorRename),
    ...reorderedLines(preview.change, authorRename, wrap),
  ];
}

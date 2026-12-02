// The text line of a value both update tools write in the Library's spelling instead of the case asked
// for (ADR-0039): Calibre keeps one item per name in any case, so the asked case would rename the item
// on every Book. Pure.
import type { CategoryField, LibrarySpelling } from "../library/category-item.js";

// calibre_rename_category_item takes no author: renaming one also moves Book folders (ADR-0037).
const caseChangeSteer = (field: CategoryField): string =>
  field === "authors" ? "" : " To change its case on every Book, use calibre_rename_category_item.";

/** One value's line: "writes" in a Preview, "wrote" once the write is done. */
export const spellingLine = (verb: "writes" | "wrote", { field, asked, written }: LibrarySpelling): string =>
  `${field}: ${verb} \`${written}\`, as the Library spells it (asked \`${asked}\`).${caseChangeSteer(field)}`;

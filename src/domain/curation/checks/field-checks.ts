// The Metadata checks of a Book's plain Fields (#458): Fields left empty, and a title that is a raw
// file name. Ported from the Old server's quality checks. Pure.
import { looksLikeRawFilename } from "../../book/filename-guess.js";
import { hasRealAuthor } from "../authors.js";
import type { CheckedBook } from "../metadata-check.js";
import { adviceOnly, issueOf, type BookRule } from "./rule.js";

/** The Fields a Book lacks, by the names calibre_update_book takes them. */
function missingFields(book: CheckedBook): string[] {
  const fields: [string, boolean][] = [
    ["authors", !hasRealAuthor(book.authors)],
    ["pubdate", !book.published],
    ["publisher", !book.publisher],
    ["tags", book.tags.length === 0],
  ];
  return fields.flatMap(([name, missing]) => (missing ? [name] : []));
}

export const FIELD_CHECKS: Record<"missing_metadata" | "raw_filename_title", BookRule> = {
  // identifiers are not counted: a Book without an ISBN is no_isbn (Spec #455, Q4)
  missing_metadata: (book) => {
    const missing = missingFields(book);
    if (missing.length === 0) return undefined;
    return issueOf(book, "missing_metadata", {
      message: `Missing metadata: ${missing.join(", ")}.`,
      fix: adviceOnly("Fill in the missing Fields."),
    });
  },
  raw_filename_title: (book) =>
    looksLikeRawFilename(book.title, book.authors)
      ? issueOf(book, "raw_filename_title", {
          message: "Title looks like a raw file name.",
          fix: adviceOnly(
            "Run calibre_lookup_metadata with this book_id: it looks the Book up online and proposes its title.",
          ),
        })
      : undefined,
};

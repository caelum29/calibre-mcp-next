// The Metadata checks of a Book's authors (#458): a value that is not one person's name, and a stored
// author sort that does not follow from the authors. Ported from the Old server's quality checks. Pure.
import { authorSuspectReason, authorToAuthorSort, hasRealAuthor, type AuthorSuspectReason } from "../authors.js";
import { adviceOnly, issueOf, type BookRule } from "./rule.js";

const SUSPECT_HINT: Record<AuthorSuspectReason, string> = {
  comma: 'several people glued together or an unflipped "Last, First"',
  semicolon: 'importer residue (";")',
  "no-letters": "no letters (a year or number from the filename)",
};

export const AUTHOR_CHECKS: Record<"authors_suspect" | "author_sort_mismatch", BookRule> = {
  // one issue per Book, naming every suspect value (old #201)
  authors_suspect: (book) => {
    const bad = book.authors.flatMap((author) => {
      const reason = authorSuspectReason(author);
      return reason ? [`"${author}" (${SUSPECT_HINT[reason]})`] : [];
    });
    if (bad.length === 0) return undefined;
    return issueOf(book, "authors_suspect", {
      message: `Suspect author value(s): ${bad.join("; ")}.`,
      names: book.authors.filter((author) => authorSuspectReason(author)),
      fix: adviceOnly("Set one person per author, First Last."),
    });
  },
  // info: the expected form is a heuristic, and an author sort set by hand may well be right
  author_sort_mismatch: (book) => {
    const stored = book.authorSort;
    if (!stored || !hasRealAuthor(book.authors)) return undefined;
    const expected = book.authors.map(authorToAuthorSort).join(" & ");
    if (expected.toLowerCase() === stored.trim().toLowerCase()) return undefined;
    return issueOf(book, "author_sort_mismatch", {
      severity: "info",
      message: `author_sort "${stored}" differs from "${expected}".`,
      names: [stored, expected],
      fix: {
        advice: "Verify first: an author sort set by hand may well be right.",
        tool: "calibre_update_book",
        changes: { authorSort: expected },
      },
    });
  },
};

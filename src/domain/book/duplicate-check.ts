// The duplicate check before an upload (#33, #204, #341): which Library searches find the
// candidates for a file, and which candidates it duplicates, by ISBN or by the same-work matcher
// that find_duplicates uses. Pure: the searches run through the read port. The query building is
// ported from calibre-mcp src/tools/add-dup-probe.ts.
import { mainTitle, matchAddedBook } from "./add-probe.js";
import type { Book } from "./book.js";
import type { FileProbe } from "./file-probe.js";
import { toIsbn10, toIsbn13 } from "./isbn.js";
import { foldAccents, type CandidateBook } from "./normalize.js";

/** The Books a file duplicates, and why. */
export interface DuplicateMatch {
  /** Book ids, ascending. */
  of: number[];
  reason: "isbn" | "title";
}

/** Enough title words to find the work; a long subtitle would only narrow the search. */
const MAX_TITLE_WORDS = 8;

/**
 * `title:"w1 w2 …"` over the title's first words (letters and digits only, so nothing to quote):
 * the search that finds the Books with these title words; undefined for a title without words.
 */
export function titleQuery(title: string): string | undefined {
  const words = foldAccents(title)
    .split(/[^\p{L}\p{N}\p{M}]+/u)
    .filter(Boolean)
    .slice(0, MAX_TITLE_WORDS);
  return words.length > 0 ? `title:"${words.join(" ")}"` : undefined;
}

// A leading `=` (exact), `~` (regex) or `^` turns Calibre's `title:` into another match kind.
const searchable = (main: string): string => main.replace(/^[\s=~^]+/, "");

// Calibre's quoted search string escapes `\` and `"` with a backslash.
const escapeQuoted = (text: string): string => text.replaceAll(/[\\"]/g, String.raw`\$&`);

/**
 * `identifiers:isbn:` for both forms of a `978` ISBN in one expression, the one form of any other:
 * the Library keeps the ISBN-10s written before ADR-0033 and by other tools (#232).
 */
function isbnQuery(isbn: string): string {
  const isbn13 = toIsbn13(isbn);
  const isbn10 = toIsbn10(isbn13);
  const query = `identifiers:isbn:${isbn13}`;
  return isbn10 === undefined ? query : `${query} or identifiers:isbn:${isbn10}`;
}

/**
 * The Calibre search expressions whose hits are the file's candidates: its ISBN, its title words,
 * and its title before the subtitle, since `title:"…"` only finds titles containing every word (#370).
 */
export function duplicateQueries(probe: FileProbe): string[] {
  const main = searchable(mainTitle(probe.title) ?? "");
  const queries = [
    probe.isbn === undefined ? undefined : isbnQuery(probe.isbn),
    titleQuery(probe.title),
    main ? `title:"${escapeQuoted(main)}"` : undefined,
  ];
  return [...new Set(queries.flatMap((query) => (query === undefined ? [] : [query])))];
}

/** What the matcher reads of a Library Book. */
export function candidateOf(book: Book): CandidateBook {
  const candidate: CandidateBook = {
    id: book.id,
    title: book.title,
    authors: book.authors,
    identifiers: book.identifiers,
  };
  if (book.published !== undefined) candidate.pubdate = book.published;
  return candidate;
}

/** The candidate with its ISBN as ISBN-13, so an ISBN-10 and its ISBN-13 compare equal. */
function withIsbn13(book: CandidateBook): CandidateBook {
  const { isbn } = book.identifiers;
  return isbn === undefined ? book : { ...book, identifiers: { ...book.identifiers, isbn: toIsbn13(isbn) } };
}

/** The id the probe takes in the matcher: Calibre numbers Books from 1, so no candidate has it. */
const PROBE_ID = 0;

/** The candidates the file duplicates; undefined when none. */
export function findDuplicates(probe: FileProbe, candidates: readonly CandidateBook[]): DuplicateMatch | undefined {
  const identifiers = probe.isbn === undefined ? {} : { isbn: probe.isbn };
  const added = withIsbn13({ id: PROBE_ID, title: probe.title, authors: probe.authors, identifiers });
  const match = matchAddedBook(added, candidates.map(withIsbn13));
  return match && { of: match.of, reason: match.reason };
}

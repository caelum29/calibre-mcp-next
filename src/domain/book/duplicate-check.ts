// The duplicate check before an upload (#33, #204, #341): which Library searches find the
// candidates for a file, and which candidates it duplicates under the one Duplicate rule (#487),
// by ISBN or by the same work. Pure: the searches run through the read port. The query building is
// ported from calibre-mcp src/tools/add-dup-probe.ts.
import { workTitle } from "../curation/duplicates.js";
import { mainTitle, matchAddedBook } from "./add-probe.js";
import type { Book } from "./book.js";
import type { FileProbe } from "./file-probe.js";
import { isbnForms } from "./isbn.js";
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

/** `title:"…"` over `text` as it is, symbols kept; undefined when nothing is left to search. */
export function exactTitleQuery(text: string): string | undefined {
  const wanted = searchable(text);
  return wanted ? `title:"${escapeQuoted(wanted)}"` : undefined;
}

/**
 * One key for the searches that find the same Books: Calibre matches text whatever its case,
 * punctuation and spacing.
 */
export const searchKey = (query: string): string => query.toLowerCase().replaceAll(/[\s\p{P}]+/gu, "");

/** The text of a `title:"…"` query as Calibre compares it: it ignores accents too. */
const comparedText = (query: string): string => searchKey(foldAccents(query.slice("title:".length).toLowerCase()));

/**
 * The title searches of `queries` that are built, plus one for `text` as it is, its symbols kept,
 * which the title words lose ("C++", #809). It is left out when a search already sent finds every Book
 * it would, as a title holding the longer text holds the shorter one, and for no letter or digit.
 */
function withSymbolSearch(text: string, queries: readonly (string | undefined)[]): string[] {
  const sent = [...new Set(queries.flatMap((query) => (query === undefined ? [] : [query])))];
  const exact = titleQuery(text) === undefined ? undefined : exactTitleQuery(text);
  if (exact === undefined || sent.some((query) => comparedText(exact).includes(comparedText(query)))) return sent;
  return [...sent, exact];
}

/** The searches for the Book Calibre's own check skipped, by the title it read from the file. */
export const skippedBookQueries = (title: string): string[] => withSymbolSearch(title, [titleQuery(title)]);

/**
 * `identifiers:isbn:` for both forms of a `978` ISBN in one expression, the one form of any other:
 * the Library keeps the ISBN-10s written before ADR-0033 and by other tools (#232).
 */
const isbnQuery = (isbn: string): string =>
  isbnForms(isbn)
    .map((form) => `identifiers:isbn:${form}`)
    .join(" or ");

/**
 * The Calibre search expressions whose hits are the file's candidates: its ISBN, its title words,
 * its title before the subtitle, since `title:"…"` only finds titles containing every word (#370),
 * and its bare work title with its symbols (#809).
 */
export function duplicateQueries(probe: FileProbe): string[] {
  const bare = workTitle({ id: PROBE_ID, title: probe.title, authors: [], identifiers: {} });
  const titles = withSymbolSearch(bare, [titleQuery(probe.title), exactTitleQuery(mainTitle(probe.title) ?? "")]);
  return probe.isbn === undefined ? titles : [isbnQuery(probe.isbn), ...titles];
}

/** What the matcher reads of a Library Book. */
export function candidateOf(book: Pick<Book, "id" | "title" | "authors" | "identifiers" | "published">): CandidateBook {
  const candidate: CandidateBook = {
    id: book.id,
    title: book.title,
    authors: book.authors,
    identifiers: book.identifiers,
  };
  if (book.published !== undefined) candidate.pubdate = book.published;
  return candidate;
}

/** The id the probe takes in the matcher: Calibre numbers Books from 1, so no candidate has it. */
const PROBE_ID = 0;

/** The candidates the file duplicates; undefined when none. */
export function findDuplicates(probe: FileProbe, candidates: readonly CandidateBook[]): DuplicateMatch | undefined {
  const identifiers = probe.isbn === undefined ? {} : { isbn: probe.isbn };
  const added = { id: PROBE_ID, title: probe.title, authors: probe.authors, identifiers };
  const match = matchAddedBook(added, candidates);
  return match && { of: match.of, reason: match.reason };
}

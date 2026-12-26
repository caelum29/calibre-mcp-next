// What the Books of a Duplicate group share and where they differ (Spec #483 Q3): closed lists of
// facts, each naming the Books it holds for, so the model can explain a verdict without a score. Pure.
import type { BookSummaryRecord } from "../book/book.js";
import { pubYear } from "../book/edition.js";
import { toIsbn13 } from "../book/isbn.js";
import type { CandidateBook } from "../book/normalize.js";
import { hasRealAuthor } from "./authors.js";
import type { DifferFact, GroupFact, SharedFact } from "./duplicate-run.js";
import { isSameWork, namedEdition } from "./duplicates.js";

/** A Book of a group as the facts read it: its summary and the Duplicate rule's view of it. */
export interface FactBook {
  record: BookSummaryRecord;
  candidate: CandidateBook;
}

/** A Book summary as the Duplicate rule reads it, with the summary beside it. */
export function summaryCandidate(record: BookSummaryRecord): CandidateBook & FactBook {
  const { id, title, authors, identifiers, published } = record;
  const candidate: CandidateBook = { id, title, authors, identifiers };
  if (published !== undefined) candidate.pubdate = published;
  return { ...candidate, record, candidate };
}

/** What one fact reads of a Book; undefined when the Book has no value for it. */
type KeyOf = (book: FactBook) => string | undefined;

const isbnOf: KeyOf = ({ record }) => toIsbn13(record.identifiers["isbn"] ?? "") || undefined;

// A Book whose authors are only Calibre's "Unknown" placeholder shares authors with no Book.
const authorsOf: KeyOf = ({ record }) =>
  hasRealAuthor(record.authors)
    ? record.authors
        .map((a) => a.trim().toLowerCase())
        .toSorted()
        .join("\n")
    : undefined;

const yearOf: KeyOf = ({ record }) => {
  const year = pubYear(record.published);
  return year === undefined ? undefined : String(year);
};

const editionOf: KeyOf = ({ candidate }) => {
  const edition = namedEdition(candidate);
  return edition === undefined ? undefined : String(edition);
};

const languagesOf: KeyOf = ({ record }) =>
  record.languages.length === 0 ? undefined : record.languages.toSorted().join(",");

/** The Books holding each value `keyOf` gives, in the order the values first appear. */
function byValue(books: readonly FactBook[], keyOf: KeyOf): Map<string, number[]> {
  const holders = new Map<string, number[]>();
  for (const book of books) {
    const key = keyOf(book);
    if (key !== undefined) holders.set(key, [...(holders.get(key) ?? []), book.record.id]);
  }
  return holders;
}

/** One fact per value two or more Books hold. */
function sharedValues<F extends SharedFact | DifferFact>(
  fact: F,
  holders: Map<string, number[]>,
  withValue: boolean,
): GroupFact<F>[] {
  return [...holders].flatMap(([value, bookIds]) =>
    bookIds.length > 1 ? [{ fact, bookIds, value: withValue ? value : null }] : [],
  );
}

/** One fact naming every Book with a value, when they hold two or more values. */
function differingValues<F extends DifferFact>(fact: F, holders: Map<string, number[]>): GroupFact<F>[] {
  if (holders.size < 2) return [];
  const bookIds = [...holders.values()].flat().toSorted((a, b) => a - b);
  return [{ fact, bookIds, value: null }];
}

/** The sets of Books joined by the same-work rule, two or more each. */
function sameWorkSets(books: readonly FactBook[]): GroupFact<"same_work">[] {
  const sets: FactBook[][] = [];
  for (const book of books) {
    const joined = sets.filter((set) => set.some((other) => isSameWork(book.candidate, other.candidate)));
    const merged = [...joined.flat(), book];
    sets.splice(0, sets.length, ...sets.filter((set) => !joined.includes(set)), merged);
  }
  return sets
    .flatMap((set) => (set.length > 1 ? [set.map((book) => book.record.id).toSorted((a, b) => a - b)] : []))
    .toSorted((x, y) => (x[0] ?? 0) - (y[0] ?? 0))
    .map((bookIds) => ({ fact: "same_work", bookIds, value: null }));
}

/** What the Books of a group (ordered by id) have in common, in SHARED_FACTS order. */
export function sharedFacts(books: readonly FactBook[]): GroupFact<SharedFact>[] {
  return [
    ...sharedValues("same_isbn", byValue(books, isbnOf), true),
    ...sameWorkSets(books),
    ...sharedValues("same_authors", byValue(books, authorsOf), false),
    ...sharedValues("same_published_year", byValue(books, yearOf), true),
  ];
}

/** The Formats two or more Books hold, one fact each, in name order: a Book merge keeps one copy. */
function sharedFormats(books: readonly FactBook[]): GroupFact<"both_have_format">[] {
  const holders = new Map<string, number[]>();
  for (const { record } of books) {
    for (const format of record.formats ?? []) holders.set(format, [...(holders.get(format) ?? []), record.id]);
  }
  const sorted = new Map([...holders].toSorted(([x], [y]) => x.localeCompare(y)));
  return sharedValues<"both_have_format">("both_have_format", sorted, true).map((fact) => withSizes(books, fact));
}

/** The fact with each named Book's file size, left out unless Calibre gave every one (#491). */
function withSizes(books: readonly FactBook[], fact: GroupFact<"both_have_format">): GroupFact<"both_have_format"> {
  const sizes = fact.bookIds.flatMap((id) => {
    const held = books.find(({ record }) => record.id === id)?.record.formatSizes;
    const file = held?.find(({ format }) => format === fact.value);
    return file ? [file.size] : [];
  });
  return sizes.length === fact.bookIds.length ? { ...fact, sizes } : fact;
}

/** The edition the titles of some Books name while others name none: one fact per edition named. */
function editionOnOneSide(books: readonly FactBook[]): GroupFact<"edition_on_one_side">[] {
  const holders = byValue(books, editionOf);
  const unmarked = books.some((book) => editionOf(book) === undefined);
  return unmarked ? [...holders].map(([value, bookIds]) => ({ fact: "edition_on_one_side", bookIds, value })) : [];
}

/** Where the Books of a group (ordered by id) differ, in DIFFER_FACTS order. */
export function differFacts(books: readonly FactBook[]): GroupFact<DifferFact>[] {
  const titles = byValue(books, ({ record }) => record.title);
  return [
    ...differingValues("isbns_differ", byValue(books, isbnOf)),
    ...sharedFormats(books),
    ...differingValues("languages_differ", byValue(books, languagesOf)),
    ...differingValues("published_years_differ", byValue(books, yearOf)),
    ...editionOnOneSide(books),
    ...differingValues("titles_differ", titles),
  ];
}

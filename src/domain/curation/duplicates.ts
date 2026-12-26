// The one Duplicate rule (GLOSSARY: Duplicate, Duplicate group; Spec #483 Q2): pair verdicts and Duplicate
// groups, called by calibre_add_books and calibre_find_duplicates alike so they never disagree. Pure;
// ported from calibre-mcp's workMatch, groupWorkMatch, splitByEdition and add-time probe (ADR-0017).
import { toIsbn13 } from "../book/isbn.js";
import {
  editionsCompatible,
  bareTitle,
  similarParts,
  type CandidateBook,
  type SimilarParts,
} from "../book/normalize.js";
import { volumeNumbersConflict } from "../book/volume-number.js";

/**
 * How alike Books are: `same` work, `edition?` when only one side names a later edition (an
 * unmarked title reads as the 1st edition), `different` when the editions or the volume numbers
 * conflict or the works differ.
 */
export type DuplicateVerdict = "same" | "edition?" | "different";

/** Why two Books are Duplicates: the same ISBN, or the same work. */
export type DuplicateReason = "isbn" | "title";

/** A Duplicate group: its Books ordered by id, and its worst pairwise verdict. */
export interface DuplicateGroup<T extends CandidateBook> {
  books: T[];
  verdict: DuplicateVerdict;
}

/** What the rule reads of one Book, worked out once per Book. */
interface Profile<T extends CandidateBook = CandidateBook> {
  book: T;
  /** ISBN-13 form, so an ISBN-10 and its ISBN-13 are one ISBN. */
  isbn?: string | undefined;
  /** Undefined for a title without letters or digits: such a Book is never the same work (#241). */
  fuzzy?: Fuzzy | undefined;
}

/** A Book's fuzzy parts with its authors, and of its title alone. */
interface Fuzzy {
  withAuthors: SimilarParts;
  /** Without the pubdate either (#370). */
  titleOnly: SimilarParts;
}

// A title with no whitespace is a filename slug ("learning-go-2nd-edition"): its separators
// stand for spaces, so the edition parser sees "learning go 2nd edition". Titles with spaces
// keep their dots/dashes ("Node.js", "Sci-Fi"); the fuzzy key drops them anyway after parsing.
function unslug(b: CandidateBook): CandidateBook {
  return /\s/.test(b.title) ? b : { ...b, title: b.title.replaceAll(/[-_.]+/g, " ") };
}

// A raw import has no authors yet, so its authors are unknown rather than different: such a pair is
// compared by title alone. Its pubdate is the file's own metadata date, not the edition's, so it is
// dropped too (#370); the title's edition, year and subtitle signals still split editions.
function titleOnly({ pubdate: _pubdate, ...b }: CandidateBook): CandidateBook {
  return { ...b, authors: [] };
}

function profileOf<T extends CandidateBook>(book: T): Profile<T> {
  const isbn = toIsbn13(book.identifiers.isbn ?? "");
  const unslugged = unslug(book);
  const withAuthors = similarParts(unslugged);
  const bare = similarParts(titleOnly(unslugged));
  return {
    book,
    isbn: isbn || undefined,
    fuzzy: withAuthors && bare && { withAuthors, titleOnly: bare },
  };
}

/** The parts a pair is compared by: the titles alone when either Book has no authors. */
function pairParts(a: Profile, b: Profile): [SimilarParts, SimilarParts] | undefined {
  if (a.fuzzy === undefined || b.fuzzy === undefined) return undefined;
  const byTitle = a.book.authors.length === 0 || b.book.authors.length === 0;
  return byTitle ? [a.fuzzy.titleOnly, b.fuzzy.titleOnly] : [a.fuzzy.withAuthors, b.fuzzy.withAuthors];
}

const sameIsbn = (a: Profile, b: Profile): boolean => a.isbn !== undefined && a.isbn === b.isbn;

/** The pair's parts when it is the same work with no conflicting edition or volume number; undefined otherwise. */
function sameWorkParts(a: Profile, b: Profile): [SimilarParts, SimilarParts] | undefined {
  const parts = pairParts(a, b);
  return parts && parts[0].key === parts[1].key && editionsCompatible(...parts) ? parts : undefined;
}

const sameWork = (a: Profile, b: Profile): boolean => sameWorkParts(a, b) !== undefined;

/**
 * Kept apart in any group: both name different editions or volume numbers, the same work with
 * conflicting edition signals, or the same title under other authors, which is another work: a Book
 * without authors, like both, must not join them.
 */
function keptApart(a: Profile, b: Profile): boolean {
  const parts = pairParts(a, b);
  if (parts === undefined) return false;
  const [pa, pb] = parts;
  const namedEditions = pa.edition !== undefined && pb.edition !== undefined && pa.edition !== pb.edition;
  const volumeConflict = volumeNumbersConflict(pa.volumeNumbers, pb.volumeNumbers);
  const editionConflict = pa.key === pb.key && !editionsCompatible(pa, pb);
  const byAuthors = a.book.authors.length > 0 && b.book.authors.length > 0;
  const otherAuthors = a.fuzzy?.titleOnly.key === b.fuzzy?.titleOnly.key && pa.key !== pb.key;
  return namedEditions || volumeConflict || editionConflict || (byAuthors && otherAuthors);
}

function verdictOf(a: Profile, b: Profile): DuplicateVerdict {
  if (sameIsbn(a, b)) return "same";
  const parts = sameWorkParts(a, b);
  if (parts === undefined) return "different";
  // An unmarked title reads as the 1st edition: "X" vs "X 1st Edition" stays the same work.
  return (parts[0].edition ?? 1) === (parts[1].edition ?? 1) ? "same" : "edition?";
}

/** The title the rule compares a Book by, for a search of its Duplicates (#492). */
export function workTitle(book: CandidateBook): string {
  return bareTitle(unslug(book).title);
}

/** Why `a` and `b` are Duplicates (the ISBN before the title); undefined when they are not. */
export function duplicateReason(a: CandidateBook, b: CandidateBook): DuplicateReason | undefined {
  const [pa, pb] = [profileOf(a), profileOf(b)];
  if (sameIsbn(pa, pb)) return "isbn";
  return sameWork(pa, pb) ? "title" : undefined;
}

/** Whether two Books are the same work with no conflicting edition or volume number, whatever their ISBNs (#490). */
export function isSameWork(a: CandidateBook, b: CandidateBook): boolean {
  return sameWork(profileOf(a), profileOf(b));
}

/** The edition a Book's title names (2 for "Second Edition"), as the rule reads it; undefined for none. */
export function namedEdition(book: CandidateBook): number | undefined {
  return profileOf(book).fuzzy?.withAuthors.edition;
}

/** The verdict on one pair of Books; a pair with the same ISBN reads `same` whatever its titles. */
export function pairVerdict(a: CandidateBook, b: CandidateBook): DuplicateVerdict {
  return verdictOf(profileOf(a), profileOf(b));
}

const VERDICT_RANK: Record<DuplicateVerdict, number> = { same: 0, "edition?": 1, different: 2 };

function worstVerdict(profiles: readonly Profile[]): DuplicateVerdict {
  return profiles
    .flatMap((a, i) => profiles.slice(i + 1).map((b) => verdictOf(a, b)))
    .reduce<DuplicateVerdict>(
      (worst, verdict) => (VERDICT_RANK[verdict] > VERDICT_RANK[worst] ? verdict : worst),
      "same",
    );
}

/** The worst pairwise verdict of a set of Books; a one-Book set is `same`. */
export function groupVerdict(books: readonly CandidateBook[]): DuplicateVerdict {
  return worstVerdict(books.map((book) => profileOf(book)));
}

// The more edition signals a Book carries, the earlier it seeds a cluster (#242).
function specificity({ fuzzy }: Profile): number {
  const parts = fuzzy?.withAuthors;
  return [parts?.subtitle, parts?.edition, parts?.titleYear, parts?.pubYear].filter((v) => v !== undefined).length;
}

/** The Books sharing one ISBN, which always stay together; a Book without an ISBN is a unit alone. */
function isbnUnits<P extends Profile>(profiles: readonly P[]): P[][] {
  const byIsbn = new Map<string, P[]>();
  const alone: P[][] = [];
  for (const p of profiles) {
    const unit = p.isbn === undefined ? undefined : byIsbn.get(p.isbn);
    if (unit) unit.push(p);
    else if (p.isbn === undefined) alone.push([p]);
    else byIsbn.set(p.isbn, [p]);
  }
  return [...byIsbn.values(), ...alone];
}

const lowestId = (unit: readonly Profile[]): number => Math.min(...unit.map((p) => p.book.id));
const mostSpecific = (unit: readonly Profile[]): number => Math.max(...unit.map((p) => specificity(p)));

/** Most specific first, then by lowest id, so the groups never depend on the order Books come in. */
const seedOrder = (x: readonly Profile[], y: readonly Profile[]): number =>
  mostSpecific(y) - mostSpecific(x) || lowestId(x) - lowestId(y);

/** A unit joins a cluster when one of its Books is the same work as one there, and none is kept apart. */
function fits(unit: readonly Profile[], cluster: readonly Profile[]): boolean {
  return (
    unit.some((u) => cluster.some((c) => sameWork(u, c))) && unit.every((u) => cluster.every((c) => !keptApart(u, c)))
  );
}

/**
 * The edition split (#242): units join the first cluster they fit, most specific first, so an
 * unmarked Book never bridges two editions and a Book without authors never bridges two authors' works.
 * A plain scan of every cluster: a Library is grouped in memory only up to 2000 Books (Spec #483 Q4).
 */
function clusters<P extends Profile>(units: readonly P[][]): P[][] {
  const all: P[][] = [];
  for (const unit of units.toSorted(seedOrder)) {
    const home = all.find((cluster) => fits(unit, cluster));
    if (home) home.push(...unit);
    else all.push([...unit]);
  }
  return all;
}

/**
 * The Duplicate groups among `books`: connected sets of two or more Books under the Duplicate rule,
 * after the edition split, each with its worst pairwise verdict. Groups are ordered by their lowest
 * Book id, the Books inside a group by id.
 */
export function duplicateGroups<T extends CandidateBook>(books: readonly T[]): DuplicateGroup<T>[] {
  return clusters(isbnUnits(books.map((book) => profileOf(book))))
    .filter((cluster) => cluster.length > 1)
    .map((cluster) => cluster.toSorted((a, b) => a.book.id - b.book.id))
    .toSorted((x, y) => lowestId(x) - lowestId(y))
    .map((cluster) => ({ books: cluster.map((p) => p.book), verdict: worstVerdict(cluster) }));
}

// The one Duplicate rule (GLOSSARY: Duplicate, Duplicate group; Spec #483 Q2): whether two Books are
// Duplicates and with which verdict, and the Duplicate groups of a set of Books. calibre_add_books
// calls it before an upload and calibre_find_duplicates over a Library, so the two never disagree.
// Pure. Verdicts and the edition split ported from calibre-mcp's duplicates.ts and normalize.ts
// (workMatch, groupWorkMatch, splitByEdition; ADR-0017), same work as its add-time probe (#341, #370).
import { toIsbn13 } from "../book/isbn.js";
import { editionsCompatible, similarParts, type CandidateBook, type SimilarParts } from "../book/normalize.js";

/**
 * How alike Books are: `same` work, `edition?` when only one side names a later edition (an
 * unmarked title reads as the 1st edition), `different` when the editions conflict or the works differ.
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
interface Profile<T extends CandidateBook> {
  book: T;
  /** ISBN-13 form, so an ISBN-10 and its ISBN-13 are one ISBN. */
  isbn?: string | undefined;
  /** Fuzzy parts with authors; undefined for a title without letters or digits (#241). */
  parts?: SimilarParts | undefined;
  /** Fuzzy parts of the title alone, without the pubdate (#370). */
  titleParts?: SimilarParts | undefined;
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
  return {
    book,
    isbn: isbn || undefined,
    parts: similarParts(unslugged),
    titleParts: similarParts(titleOnly(unslugged)),
  };
}

/** The parts a pair is compared by: the titles alone when either Book has no authors. */
function pairParts(a: Profile<CandidateBook>, b: Profile<CandidateBook>): [SimilarParts, SimilarParts] | undefined {
  const byTitle = a.book.authors.length === 0 || b.book.authors.length === 0;
  const [pa, pb] = byTitle ? [a.titleParts, b.titleParts] : [a.parts, b.parts];
  return pa && pb ? [pa, pb] : undefined;
}

const sameIsbn = (a: Profile<CandidateBook>, b: Profile<CandidateBook>): boolean =>
  a.isbn !== undefined && a.isbn === b.isbn;

/** The same work with no conflicting edition. */
function sameWork(a: Profile<CandidateBook>, b: Profile<CandidateBook>): boolean {
  const parts = pairParts(a, b);
  return parts !== undefined && parts[0].key === parts[1].key && editionsCompatible(...parts);
}

// The same title under other authors is another work: a Book without authors, like both, must not join them.
function otherAuthors(a: Profile<CandidateBook>, b: Profile<CandidateBook>): boolean {
  const byAuthors = a.book.authors.length > 0 && b.book.authors.length > 0;
  return byAuthors && a.titleParts?.key === b.titleParts?.key && a.parts?.key !== b.parts?.key;
}

/**
 * Kept apart in any group: both name different editions, the same work with conflicting edition
 * signals, or the same title under other authors.
 */
function apart(a: Profile<CandidateBook>, b: Profile<CandidateBook>): boolean {
  const parts = pairParts(a, b);
  if (parts === undefined) return false;
  const [pa, pb] = parts;
  const namedEditions = pa.edition !== undefined && pb.edition !== undefined && pa.edition !== pb.edition;
  return namedEditions || (pa.key === pb.key && !editionsCompatible(pa, pb)) || otherAuthors(a, b);
}

function verdictOf(a: Profile<CandidateBook>, b: Profile<CandidateBook>): DuplicateVerdict {
  if (sameIsbn(a, b)) return "same";
  const parts = pairParts(a, b);
  if (parts === undefined || !sameWork(a, b)) return "different";
  return (parts[0].edition ?? 1) === (parts[1].edition ?? 1) ? "same" : "edition?";
}

/** Why `a` and `b` are Duplicates (the ISBN before the title); undefined when they are not. */
export function duplicateReason(a: CandidateBook, b: CandidateBook): DuplicateReason | undefined {
  const [pa, pb] = [profileOf(a), profileOf(b)];
  if (sameIsbn(pa, pb)) return "isbn";
  return sameWork(pa, pb) ? "title" : undefined;
}

/** The verdict on one pair of Books; a pair with the same ISBN reads `same` whatever its titles. */
export function pairVerdict(a: CandidateBook, b: CandidateBook): DuplicateVerdict {
  return verdictOf(profileOf(a), profileOf(b));
}

const VERDICT_RANK: Record<DuplicateVerdict, number> = { same: 0, "edition?": 1, different: 2 };

function worstVerdict(profiles: readonly Profile<CandidateBook>[]): DuplicateVerdict {
  let worst: DuplicateVerdict = "same";
  for (const [i, a] of profiles.entries()) {
    for (const b of profiles.slice(i + 1)) {
      const verdict = verdictOf(a, b);
      if (VERDICT_RANK[verdict] > VERDICT_RANK[worst]) worst = verdict;
    }
  }
  return worst;
}

/** The worst pairwise verdict of a set of Books; a one-Book set is `same`. */
export function groupVerdict(books: readonly CandidateBook[]): DuplicateVerdict {
  return worstVerdict(books.map((book) => profileOf(book)));
}

/** Number of edition signals a Book carries: the most specific Books seed clusters. */
function specificity({ parts }: Profile<CandidateBook>): number {
  if (parts === undefined) return 0;
  return [parts.subtitle, parts.edition, parts.titleYear, parts.pubYear].filter((v) => v !== undefined).length;
}

/** The Books sharing one ISBN, which always stay together; a Book without an ISBN is a unit alone. */
function isbnUnits<T extends CandidateBook>(profiles: readonly Profile<T>[]): Profile<T>[][] {
  const byIsbn = new Map<string, Profile<T>[]>();
  const units: Profile<T>[][] = [];
  for (const profile of profiles) {
    const unit = profile.isbn === undefined ? undefined : byIsbn.get(profile.isbn);
    if (unit) unit.push(profile);
    else {
      units.push([profile]);
      if (profile.isbn !== undefined) byIsbn.set(profile.isbn, units.at(-1) ?? []);
    }
  }
  return units;
}

const lowestId = (unit: readonly Profile<CandidateBook>[]): number => Math.min(...unit.map((p) => p.book.id));

/** Most specific first, then by lowest id, so the groups never depend on the order Books come in. */
function seedOrder(x: readonly Profile<CandidateBook>[], y: readonly Profile<CandidateBook>[]): number {
  const most = (unit: readonly Profile<CandidateBook>[]) => Math.max(...unit.map((p) => specificity(p)));
  return most(y) - most(x) || lowestId(x) - lowestId(y);
}

/** A unit joins a cluster when one of its Books is the same work as one there, and none is kept apart. */
function fits(unit: readonly Profile<CandidateBook>[], cluster: readonly Profile<CandidateBook>[]): boolean {
  return unit.some((u) => cluster.some((c) => sameWork(u, c))) && unit.every((u) => cluster.every((c) => !apart(u, c)));
}

/** Where a Book can find the same work: the main title, since the same work has the same one. */
const titleKey = (p: Profile<CandidateBook>): string | undefined => p.titleParts?.key;

/**
 * The edition split (#242): units join the first cluster they fit, most specific first, so an
 * unmarked Book never bridges two editions and a Book without authors never bridges two authors' works.
 */
function clusters<T extends CandidateBook>(units: Profile<T>[][]): Profile<T>[][] {
  const all: Profile<T>[][] = [];
  const byTitle = new Map<string, Profile<T>[][]>();
  for (const unit of units.toSorted(seedOrder)) {
    const keys = [...new Set(unit.flatMap((p) => titleKey(p) ?? []))];
    const candidates = new Set(keys.flatMap((key) => byTitle.get(key) ?? []));
    const home = all.find((cluster) => candidates.has(cluster) && fits(unit, cluster));
    const cluster = home ?? [];
    if (!home) all.push(cluster);
    cluster.push(...unit);
    for (const key of keys) byTitle.set(key, [...new Set([...(byTitle.get(key) ?? []), cluster])]);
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

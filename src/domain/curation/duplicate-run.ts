// A run of calibre_find_duplicates (GLOSSARY: Duplicate group): the Duplicate groups of the Books one
// call selects, compared with the whole Library, each with its verdict, what its Books share and where
// they differ, and its Target Book; one page of them, continued by a Cursor. Pure types and limits.
import type { ResolvedBookRef } from "../book/book-ref.js";
import type { InvalidCursor } from "../kernel/cursor.js";
import type { Limit } from "../kernel/limit.js";
import type { DuplicateVerdict } from "./duplicates.js";

/**
 * Most Books one run takes (Spec #483 Q4): a Library of up to this many is compared in memory; a larger
 * one is searched per selected Book, and a selection over this many answers `capped`.
 */
export const MAX_COMPARED_BOOKS = 2000;

/** Duplicate groups per page, within the ADR-0010 budget of about 8K tokens over both channels. */
export const DUPLICATE_GROUPS_LIMIT = { max: 20, default: 20, min: 1 } as const satisfies Limit;

/** What chosen Books have in common, each fact naming the Books it holds for. */
export const SHARED_FACTS = ["same_isbn", "same_work", "same_authors", "same_published_year"] as const;

/** Where chosen Books differ, each fact naming the Books it holds for. */
export const DIFFER_FACTS = [
  "isbns_differ",
  "both_have_format",
  "languages_differ",
  "published_years_differ",
  "edition_on_one_side",
  "titles_differ",
] as const;

export type SharedFact = (typeof SHARED_FACTS)[number];
export type DifferFact = (typeof DIFFER_FACTS)[number];

/** One shared or differing fact: what it is, the Books it names, and its value where it has one (an ISBN, a Format). */
export interface GroupFact<F extends SharedFact | DifferFact> {
  fact: F;
  bookIds: number[];
  value: string | null;
  /** On `both_have_format`: each Book's file size in bytes, in `bookIds` order (#491). */
  sizes?: number[];
}

/** The rule that decided a group's Target Book (Spec #483 Q5), in the order they are tried. */
export const TARGET_RULES = ["formats", "isbn", "fields", "annotations", "lowest_id"] as const;

export type TargetRule = (typeof TARGET_RULES)[number];

/** One Book of a chosen set, with what the model needs to decide without calibre_get_book. */
export interface ChosenBook {
  id: number;
  title: string;
  authors: string[];
  /** Formats in upper case. */
  formats: string[];
  /** The `isbn` identifier as stored; null when the Book has none. */
  isbn: string | null;
  /** The calendar day of the publication date; null when Calibre has none. */
  published: string | null;
  languages: string[];
  /** Its highlights and bookmarks (#491); null until read, and when Calibre gives this login none. */
  annotationCount?: number | null;
}

/** What is known about a chosen set of Books, Duplicates or not. */
export interface BookFacts {
  /** The worst pairwise verdict of the set. */
  verdict: DuplicateVerdict;
  /** Every Book of the set, by id. */
  books: ChosenBook[];
  shared: GroupFact<SharedFact>[];
  differ: GroupFact<DifferFact>[];
}

/** One Book of a Duplicate group. */
export interface DuplicateBook extends ChosenBook {
  /** Whether the call's selection names this Book; false for a Book found only as its Duplicate. */
  selected: boolean;
}

/** One Duplicate group of a run. */
export interface DuplicateGroupReport extends BookFacts {
  books: DuplicateBook[];
  /** The recommended Target Book and the rule that decided it. */
  targetId: number;
  targetRule: TargetRule;
  /** The other Books of the group, by id: what a Book merge would empty into the Target Book. */
  sourceIds: number[];
}

/** Why Calibre gives this login no Annotations: it refuses even the read without write access, or is too old. */
export type AnnotationsUnavailable = "write_access_denied" | "calibre_too_old";

/** One page of a run. */
export interface DuplicateRun {
  libraryId: string;
  /** The Calibre query that selected the Books; null when it was not a query. */
  query: string | null;
  /** The expression sent to Calibre for `query` when it differs from it; null otherwise. */
  sentQuery: string | null;
  /** The Search hints of `query` (#635); empty when there are none or it was not a query. */
  hints: string[];
  /** The book_ids that selected the Books; null when it was not book_ids. */
  bookIds: ResolvedBookRef[] | null;
  /** How many Books the Library holds. */
  libraryBooks: number;
  /** How many Books the selection was compared with: the whole Library, or 0 when capped. */
  compared: number;
  /**
   * How many Books the selection names that the Library has: all of them by default. Capped, what it
   * names (the book_ids, or what the query matches), 0 for every Book: nothing is read.
   */
  selected: number;
  /** Whether the run takes more than MAX_COMPARED_BOOKS, so nothing was compared. */
  capped: boolean;
  /** book_ids no Book of the Library has. */
  notFound: ResolvedBookRef[];
  /** Duplicate groups over the whole run. */
  total: number;
  groups: DuplicateGroupReport[];
  nextCursor: string | null;
  /** Why the groups have no Annotation counts (#491); absent when they have them. */
  annotationsUnavailable?: AnnotationsUnavailable;
  /** Whether the Write gate is off, so this server merges no Books. */
  writesOff: boolean;
}

/** A Cursor this run cannot continue: another tool's, unreadable, or another selection. */
export type InvalidDuplicateCursor = InvalidCursor<"other_run">;

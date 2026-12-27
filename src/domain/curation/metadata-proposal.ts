// The Metadata proposal of a lookup (GLOSSARY: Metadata proposal; ADR-0041): what the metadata found
// for a Book would fill, only where a Field is missing or weak. Ported from calibre-mcp
// src/domain/enrich/proposal.ts (ADR-0017); a warning stands where that lowered a confidence number. Pure.
import type { Book } from "../book/book.js";
import { looksLikeRawFilename, slugTitleQuery } from "../book/filename-guess.js";
import { isValidIsbn, toIsbn13 } from "../book/isbn.js";
import { authorSuspectReason, normalizeAuthors } from "./authors.js";
import type { LookupCandidate } from "./metadata-lookup.js";
import { titlesAgree } from "./title-agreement.js";

/** The Fields a proposal sets, as calibre_update_book takes them. */
export interface ProposedChanges {
  title?: string;
  authors?: string[];
  publisher?: string;
  /** The publication day, `YYYY-MM-DD`. */
  pubdate?: string;
  series?: string;
  seriesIndex?: number;
  identifiers?: { isbn: string };
}

/** One Field the proposal would fill. */
export interface ProposedField {
  field: keyof ProposedChanges;
  /** The value it replaces; undefined when the Book has none. */
  current: string | string[] | undefined;
  proposed: NonNullable<ProposedChanges[keyof ProposedChanges]>;
  reason: "missing" | "weak";
}

/** What a lookup's result would fill in a Book, and why to distrust it. */
export interface MetadataProposal {
  /** In the order the text lists them. */
  fields: ProposedField[];
  changes: ProposedChanges;
  warnings: string[];
}

/** What the proposal reads of the Book as it is. */
export type ProposedBook = Pick<Book, "title" | "authors" | "identifiers" | "publisher" | "published" | "series">;

/** The result a proposal is made from, and whether its title fits the Book's. */
export interface ChosenCandidate {
  candidate: LookupCandidate;
  agrees: boolean;
}

/** Calibre's own placeholder, and the one its sources give for a Book whose author they do not know. */
const UNKNOWN_AUTHOR = new Set(["", "unknown", "unknown author"]);
const isUnknown = (author: string): boolean => UNKNOWN_AUTHOR.has(author.trim().toLowerCase());

/** A title is weak if it's missing, a raw import filename, or a slug the lookup de-slugs (calibre-mcp #549). */
function titleIsWeak(title: string, authors: string[]): boolean {
  return title.trim().length === 0 || looksLikeRawFilename(title, authors) || slugTitleQuery(title) !== undefined;
}

/**
 * Authors are weak if empty, only the "Unknown" placeholder Calibre assigns on import, or EVERY
 * remaining entry is suspect — a glued list, an unflipped "Last, First", or junk like "2007" (calibre-mcp #201).
 * A mixed list keeps its real names, so it is never replaced wholesale.
 */
function authorsAreWeak(authors: string[]): boolean {
  const real = authors.filter((a) => !isUnknown(a));
  return real.every((a) => authorSuspectReason(a) !== undefined);
}

/** True if the publisher value is just author name(s) — a source's field mix-up (calibre-mcp #201). */
function publisherIsAuthors(publisher: string, authors: string[]): boolean {
  const known = new Set(normalizeAuthors(authors).map((a) => a.toLowerCase()));
  const names = normalizeAuthors([publisher]);
  return names.length > 0 && names.every((n) => known.has(n.toLowerCase()));
}

/** Calibre stores "no date" as the 0101-01-01 sentinel, a non-empty string. */
const isEmptyDate = (date: string | undefined): boolean => !date || date.startsWith("0101-01-01");

/** False when both titles are real and name different Books; a weak or absent title tells nothing. */
const titleFits = (book: Pick<ProposedBook, "title" | "authors">, found: LookupCandidate): boolean =>
  !found.title || titleIsWeak(book.title, book.authors) || titlesAgree(book.title, found.title);

/** The first result whose title fits the Book's, else Calibre's best match; undefined for no result. */
export function chooseCandidate(
  book: Pick<ProposedBook, "title" | "authors">,
  candidates: readonly LookupCandidate[],
): ChosenCandidate | undefined {
  const fitting = candidates.find((candidate) => titleFits(book, candidate));
  if (fitting) return { candidate: fitting, agrees: true };
  const [best] = candidates;
  return best && { candidate: best, agrees: false };
}

const missing = (field: ProposedField["field"], proposed: ProposedField["proposed"]): ProposedField => ({
  field,
  current: undefined,
  proposed,
  reason: "missing",
});

function titleFill({ title, authors }: ProposedBook, found: LookupCandidate): ProposedField[] {
  if (!found.title || !titleIsWeak(title, authors)) return [];
  if (title.trim() === "") return [missing("title", found.title)];
  return [{ field: "title", current: title, proposed: found.title, reason: "weak" }];
}

function authorsFill({ authors }: ProposedBook, foundAuthors: string[]): ProposedField[] {
  if (foundAuthors.length === 0 || !authorsAreWeak(authors)) return [];
  if (authors.length === 0) return [missing("authors", foundAuthors)];
  return [{ field: "authors", current: authors, proposed: foundAuthors, reason: "weak" }];
}

function publicationFills(current: ProposedBook, found: LookupCandidate, foundAuthors: string[]): ProposedField[] {
  const { publisher, published } = found;
  const known = [...foundAuthors, ...current.authors];
  return [
    ...(publisher && !current.publisher && !publisherIsAuthors(publisher, known)
      ? [missing("publisher", publisher)]
      : []),
    ...(published && isEmptyDate(current.published) ? [missing("pubdate", published)] : []),
  ];
}

/** The number goes with the name: Calibre would file a series set without one as number 1. */
const seriesFill = (current: ProposedBook, { series }: LookupCandidate): ProposedField[] =>
  series && !current.series ? [missing("series", series.name), missing("seriesIndex", series.index)] : [];

/** Only ADD an isbn when the Book carries none, as ISBN-13 (ADR-0033): never overwrite an identifier. */
function isbnFill(current: ProposedBook, found: LookupCandidate): ProposedField[] {
  const isbn = found.identifiers?.["isbn"];
  if (isbn === undefined || !isValidIsbn(isbn) || current.identifiers["isbn"]?.trim()) return [];
  return [missing("identifiers", { isbn: toIsbn13(isbn) })];
}

/** What `found` would fill in `current`: only missing or weak Fields, none of `ignoredFields`. */
export function buildProposal(
  current: ProposedBook,
  found: LookupCandidate,
  ignoredFields: readonly string[] = [],
): MetadataProposal {
  // Sources return "Last, First" or glued strings; Calibre wants one "First Last" per entry.
  const foundAuthors = normalizeAuthors((found.authors ?? []).filter((a) => !isUnknown(a)));
  const ignored = new Set(ignoredFields);
  const fields = [
    ...titleFill(current, found),
    ...authorsFill(current, foundAuthors),
    ...publicationFills(current, found, foundAuthors),
    ...seriesFill(current, found),
    ...isbnFill(current, found),
  ].filter(({ field }) => !ignored.has(field === "seriesIndex" ? "series" : field));
  return {
    fields,
    changes: Object.fromEntries(fields.map(({ field, proposed }) => [field, proposed])),
    // an ISBN can belong to another Book (an ad page): the titles are the tell (calibre-mcp #198)
    warnings: titleFits(current, found)
      ? []
      : [
          `title mismatch: the Book is "${current.title}" but the lookup found "${found.title ?? ""}"; it may be another Book, so verify before applying`,
        ],
  };
}

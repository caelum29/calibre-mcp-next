// The Metadata proposal of a lookup (GLOSSARY: Metadata proposal; ADR-0041): what the metadata found
// for a Book would fill, only where a Field is missing or weak. Ported from calibre-mcp
// src/domain/enrich/proposal.ts and types.ts (ADR-0017). Pure.
import { looksLikeRawFilename, slugTitleQuery } from "../book/filename-guess.js";
import { toIsbn13 } from "../book/isbn.js";
import { authorSuspectReason, normalizeAuthors } from "./authors.js";
import { titlesAgree } from "./title-agreement.js";

/** The Fields a proposal sets, as calibre_update_book takes them. */
export interface ProposedChanges {
  title?: string;
  authors?: string[];
  publisher?: string;
  pubdate?: string;
  series?: string;
  identifiers?: { isbn: string };
}

type ChangeValue = NonNullable<ProposedChanges[keyof ProposedChanges]>;

/** What the proposal reads of the Book as it is. */
export interface ProposedBook {
  title: string;
  authors: string[];
  identifiers: Record<string, string>;
  publisher?: string;
  pubdate?: string;
  series?: string;
}

/** A normalized metadata candidate from one external provider. */
export interface ProviderHit {
  source: "openlibrary" | "googlebooks";
  title?: string;
  authors?: string[];
  publisher?: string;
  /** Year or ISO-ish date string as the provider reports it. */
  pubdate?: string;
  series?: string;
  /** Best ISBN (13 preferred) this hit carries, checksum-valid. */
  isbn?: string;
  /** 0..1 — ISBN lookups score high, title/author searches are fuzzy (heuristic). */
  confidence: number;
}

/** Why a field is being proposed (drives the preview wording; never a clobber of good data). */
export type ProposeReason = "missing" | "weak";

/** One field the recovery would fill, with provenance. */
export interface ProposedField {
  /** calibre_update_book field name (title, authors, publisher, pubdate, series, identifiers). */
  field: keyof ProposedChanges;
  current?: unknown;
  proposed: ChangeValue;
  source: string;
  confidence: number;
  reason: ProposeReason;
}

/** The full recovery preview: human-facing fields + the machine-applyable `changes`. */
export interface Proposal {
  fields: ProposedField[];
  /** Subset shaped for calibre_update_book's `changes` input (allowlisted fields only). */
  changes: ProposedChanges;
  /** Effective confidence of the proposal (the hit's, lowered on a title mismatch). Unset without a hit. */
  confidence?: number;
  /** Reasons to distrust the proposal (e.g. the hit's title doesn't match the book). Unset without a hit. */
  warnings?: string[];
}

/** Calibre stores "no date" as the 0101-01-01 sentinel, a non-empty string. */
const isEmptyDate = (date: string | undefined): boolean => !date || date.startsWith("0101-01-01");

const UNKNOWN_AUTHOR = new Set(["", "unknown", "unknown author"]);
// Below any provider's fuzzy-search score (0.6): a contradicted ISBN hit is the least trustworthy.
const MISMATCH_CONFIDENCE = 0.3;

/** A title is weak if it's missing, a raw import filename, or a slug recover de-slugs (#549). */
function titleIsWeak(title: string, authors: string[]): boolean {
  return title.trim().length === 0 || looksLikeRawFilename(title, authors) || slugTitleQuery(title) !== undefined;
}

/**
 * Authors are weak if empty, only the "Unknown" placeholder Calibre assigns on import, or EVERY
 * remaining entry is suspect — a glued list, an unflipped "Last, First", or junk like "2007" (#201).
 * A mixed list keeps its real names, so it is never replaced wholesale.
 */
function authorsAreWeak(authors: string[]): boolean {
  const real = authors.filter((a) => !UNKNOWN_AUTHOR.has(a.trim().toLowerCase()));
  return real.every((a) => authorSuspectReason(a) !== undefined);
}

/** True if the publisher value is just author name(s) — a provider field mix-up (#201). */
function publisherIsAuthors(publisher: string, authors: string[]): boolean {
  const known = new Set(normalizeAuthors(authors).map((a) => a.toLowerCase()));
  const names = normalizeAuthors([publisher]);
  return names.length > 0 && names.every((n) => known.has(n.toLowerCase()));
}

/** Pick the highest-confidence hit (stable — first wins on ties). */
export function pickBestHit(hits: ProviderHit[]): ProviderHit | undefined {
  let best: ProviderHit | undefined;
  for (const h of hits) if (!best || h.confidence > best.confidence) best = h;
  return best;
}

/**
 * An ISBN can belong to another book (ad pages, #198); a real current title that disagrees with
 * the provider's is the tell, so cap the confidence and warn.
 */
function crossCheckTitle(current: ProposedBook, hit: ProviderHit): { confidence: number; warnings: string[] } {
  if (!hit.title || titleIsWeak(current.title, current.authors) || titlesAgree(current.title, hit.title)) {
    return { confidence: hit.confidence, warnings: [] };
  }
  return {
    confidence: Math.min(hit.confidence, MISMATCH_CONFIDENCE),
    warnings: [
      `title mismatch: the book is "${current.title}" but ${hit.source} returned "${hit.title}" — ` +
        `the ISBN may belong to another book; verify before applying.`,
    ],
  };
}

/** One Field a hit would fill: its present value, the proposed one and why. */
type Fill = Pick<ProposedField, "field" | "current" | "proposed" | "reason">;

const missing = (field: Fill["field"], proposed: ChangeValue): Fill => ({
  field,
  current: undefined,
  proposed,
  reason: "missing",
});

function titleFill(current: ProposedBook, hit: ProviderHit): Fill[] {
  if (!hit.title || !titleIsWeak(current.title, current.authors)) return [];
  if (!current.title.trim()) return [{ ...missing("title", hit.title), current: current.title || undefined }];
  return [{ field: "title", current: current.title, proposed: hit.title, reason: "weak" }];
}

function authorsFill(current: ProposedBook, hitAuthors: string[]): Fill[] {
  if (hitAuthors.length === 0 || !authorsAreWeak(current.authors)) return [];
  if (current.authors.length === 0) return [missing("authors", hitAuthors)];
  return [{ field: "authors", current: current.authors, proposed: hitAuthors, reason: "weak" }];
}

function publicationFills(current: ProposedBook, hit: ProviderHit, hitAuthors: string[]): Fill[] {
  const { publisher, pubdate, series } = hit;
  const known = [...hitAuthors, ...current.authors];
  return [
    ...(publisher && !current.publisher && !publisherIsAuthors(publisher, known)
      ? [missing("publisher", publisher)]
      : []),
    ...(pubdate && isEmptyDate(current.pubdate) ? [missing("pubdate", pubdate)] : []),
    ...(series && !current.series ? [missing("series", series)] : []),
  ];
}

/** Only ADD an isbn when the book carries none, as ISBN-13 so it matches the lookup key's form (#201). */
const isbnFill = (current: ProposedBook, hit: ProviderHit): Fill[] =>
  hit.isbn && !current.identifiers["isbn"] ? [missing("identifiers", { isbn: toIsbn13(hit.isbn) })] : [];

/**
 * Diff the best hit against `current` and produce a proposal. Fields are proposed only when
 * the current value is missing/weak; identifiers add a new isbn only when the book has none.
 * A hit whose title contradicts a real current title gets its confidence capped + a warning.
 */
export function buildProposal(current: ProposedBook, hits: ProviderHit[]): Proposal {
  const hit = pickBestHit(hits);
  if (!hit) return { fields: [], changes: {} };

  const { confidence, warnings } = crossCheckTitle(current, hit);
  // Providers return "Last, First" or glued strings; Calibre wants one "First Last" per entry.
  const hitAuthors = normalizeAuthors(hit.authors ?? []);
  const fills = [
    ...titleFill(current, hit),
    ...authorsFill(current, hitAuthors),
    ...publicationFills(current, hit, hitAuthors),
    ...isbnFill(current, hit),
  ];
  return {
    fields: fills.map((fill) => ({ ...fill, source: hit.source, confidence })),
    changes: Object.fromEntries(fills.map(({ field, proposed }) => [field, proposed])),
    confidence,
    warnings,
  };
}

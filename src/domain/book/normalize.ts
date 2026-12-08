// Normalization helpers for curation (duplicate detection). Pure, SDK-free, clean-room. Keys
// collapse cosmetic differences so the same work groups together. Ported from calibre-mcp
// src/domain/curation/normalize.ts (ADR-0017): the fuzzy key and its edition signals only.

import { pubYear, splitEdition, splitTrailingYear } from "./edition.js";

/** What the matcher reads of a Book: the Old server's Book, cut to these Fields. */
export interface CandidateBook {
  id: number;
  title: string;
  authors: string[];
  identifiers: { isbn?: string; [scheme: string]: string | undefined };
  /** ISO date string as returned by `/ajax`. */
  pubdate?: string;
}

/** Collapse runs of whitespace and trim. */
function collapseWs(s: string): string {
  return s.replaceAll(/\s+/g, " ").trim();
}

/**
 * Fold accents for fuzzy matching. Only Latin/Greek diacritics are dropped (café → cafe);
 * marks in other scripts are letters in their own right (Cyrillic й/ї, Japanese が, Indic
 * vowel signs), so they are recomposed via NFC instead. ё → е because Russian print treats
 * them as interchangeable.
 */
export function foldAccents(s: string): string {
  return s
    .normalize("NFKD")
    .replaceAll(/([\p{Script=Latin}\p{Script=Greek}])\p{M}+/gu, "$1")
    .normalize("NFC")
    .replaceAll("ё", "е");
}

/** Replace everything except letters, digits and (non-Latin) combining marks with a space. */
function keepWordChars(s: string): string {
  return s.replaceAll(/[^\p{L}\p{N}\p{M}\s]/gu, " ");
}

/** Lowercase → word chars only → collapse → drop a leading English article → no spaces. */
function squash(s: string): string {
  return collapseWs(keepWordChars(s))
    .replace(/^(the|a|an)\s+/, "")
    .replaceAll(/\s+/g, "");
}

/**
 * Fuzzy grouping key plus the edition signals that may still tell two same-key books
 * apart (#242). Every signal is optional: absent means "unknown", not "different".
 */
export interface SimilarParts {
  /** Main title (no subtitle/edition/year) + sorted normalized authors. */
  key: string;
  /** Normalized text after the first colon, e.g. the volume name of a series. */
  subtitle?: string | undefined;
  /** Edition number parsed from the title ("3rd Edition", "2-е издание"). */
  edition?: number | undefined;
  /** Trailing year in the title ("Excel 2019"). */
  titleYear?: number | undefined;
  /** Year of the Calibre pubdate. */
  pubYear?: number | undefined;
}

/**
 * Split a book into its fuzzy key and edition signals. Accent-folded, letters/digits of
 * any script (#241); parentheticals dropped; edition phrases and a trailing year moved to
 * side fields so "NodeJS Design Patterns 3rd Edition 2020" keys like "Node.js Design Patterns".
 *
 * Returns `undefined` when the title has no letters or digits left: such a book can't be
 * fuzzily compared, and keying it on authors alone groups unrelated books (#241).
 */
export function similarParts(book: CandidateBook): SimilarParts | undefined {
  const folded = foldAccents(book.title.toLowerCase());
  const { rest: noEdition, edition } = splitEdition(folded);
  // Parenthetical/bracketed asides ("(Special Edition)", "[print PDF]") never discriminate.
  const paren = noEdition.search(/[([]/);
  const noParen = paren > 0 ? noEdition.slice(0, paren) : noEdition;
  const { rest: noYear, year: titleYear } = splitTrailingYear(noParen);

  const colon = noYear.indexOf(":");
  const main = squash(colon > 0 ? noYear.slice(0, colon) : noYear);
  if (!main) return undefined;
  const subtitle = colon > 0 ? squash(noYear.slice(colon + 1)) : "";

  const authors = book.authors
    .map((a) => collapseWs(keepWordChars(foldAccents(a.toLowerCase()))))
    .filter(Boolean)
    .sort()
    .join(",");
  return {
    key: `${main}|${authors}`,
    subtitle: subtitle || undefined,
    edition,
    titleYear,
    pubYear: pubYear(book.pubdate),
  };
}

/**
 * Aggressive fuzzy grouping key: the {@link similarParts} key (main title + authors).
 * Deliberately lossy — "The Rust Programming Language" and "Rust Programming Language:
 * 2nd Edition" share it. Use {@link isSimilarMatch} to also respect edition signals.
 */
export function similarKey(book: CandidateBook): string | undefined {
  return similarParts(book)?.key;
}

/**
 * Pubdates this many years apart (or more) read as different editions (#242). Basis: heuristic from
 * #242, not measured on the library; revisit if the duplicate report splits true duplicates.
 */
const EDITION_YEAR_GAP = 2;

const differ = <T>(x: T | undefined, y: T | undefined) => x !== undefined && y !== undefined && x !== y;

/** True when two same-key parts carry no conflicting edition signal. */
export function editionsCompatible(a: SimilarParts, b: SimilarParts): boolean {
  if (differ(a.subtitle, b.subtitle) || differ(a.edition, b.edition) || differ(a.titleYear, b.titleYear)) {
    return false;
  }
  return a.pubYear === undefined || b.pubYear === undefined || Math.abs(a.pubYear - b.pubYear) < EDITION_YEAR_GAP;
}

/** Same work AND no conflicting edition signal — the `similar`-mode notion of a duplicate. */
export function isSimilarMatch(a: CandidateBook, b: CandidateBook): boolean {
  const pa = similarParts(a);
  const pb = similarParts(b);
  return pa !== undefined && pb !== undefined && pa.key === pb.key && editionsCompatible(pa, pb);
}

/** Lowercase + collapse whitespace — the light-touch normalization. */
function light(s: string): string {
  return collapseWs(s.toLowerCase());
}

/**
 * Exact-ish grouping key: light-normalized title + sorted light-normalized authors.
 * Groups books that are the "same" modulo case/whitespace differences.
 */
export function identicalKey(book: CandidateBook): string {
  const title = light(book.title);
  const authors = book.authors.map(light).filter(Boolean).sort().join(",");
  return `${title}|${authors}`;
}

/**
 * The one "same work?" verdict (#550), shared by `similar` scoring, `compare` and the merge
 * preview: `same` = a duplicate; `edition?` = same key, but only one side names a later
 * edition (an unmarked title may be the 1st edition, or a copy that lost its marker);
 * `different` = different key or a conflicting edition/volume signal.
 */
export type WorkMatch = "same" | "edition?" | "different";

/** Verdict for one pair of books; see {@link WorkMatch}. */
export function workMatch(a: CandidateBook, b: CandidateBook): WorkMatch {
  const pa = similarParts(a);
  const pb = similarParts(b);
  if (pa === undefined || pb === undefined || !isSimilarMatch(a, b)) return "different";
  const ea = pa.edition ?? 1;
  const eb = pb.edition ?? 1;
  // An unmarked title reads as the 1st edition: "X" vs "X 1st Edition" stays a duplicate.
  return ea === eb ? "same" : "edition?";
}

const WORK_MATCH_RANK: Record<WorkMatch, number> = { same: 0, "edition?": 1, different: 2 };

/** Worst pairwise verdict across a set of books (a 1-book set is `same`). */
export function groupWorkMatch(books: CandidateBook[]): WorkMatch {
  let worst: WorkMatch = "same";
  for (const [i, a] of books.entries()) {
    for (const b of books.slice(i + 1)) {
      const m = workMatch(a, b);
      if (WORK_MATCH_RANK[m] > WORK_MATCH_RANK[worst]) worst = m;
    }
  }
  return worst;
}

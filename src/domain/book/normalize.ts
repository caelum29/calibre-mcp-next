// Normalization helpers for curation (duplicate detection). Pure, SDK-free, clean-room. Keys
// collapse cosmetic differences so the same work groups together. Ported from calibre-mcp
// src/domain/curation/normalize.ts (ADR-0017): the fuzzy key and its edition signals only.
// The volume numbers (#862) are not from there.

import { pubYear, splitEdition, splitTrailingYear } from "./edition.js";
import { volumeNumbers, volumeNumbersConflict, type VolumeNumbers } from "./volume-number.js";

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

/**
 * One part of a title, lowercased before: word chars and the signs `+` and `#` only → collapse → drop
 * a leading English article → no spaces. The signs tell books apart: C, C++ and C# (#811). Empty for a
 * part without a letter or digit, whatever its signs.
 */
function squash(s: string): string {
  if (!/[\p{L}\p{N}]/u.test(s)) return "";
  return collapseWs(s.replaceAll(/[^\p{L}\p{N}\p{M}\s+#]/gu, " "))
    .replace(/^(the|a|an)\s+/, "")
    .replaceAll(/\s+/g, "");
}

/**
 * Fuzzy grouping key plus the signals that may still tell two same-key books apart: the edition's
 * (#242) and the volume numbers (#862). Every signal may be absent: that means "unknown", not "different".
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
  /** Volume, book and part numbers of the whole title, asides and edition tail included. */
  volumeNumbers: VolumeNumbers;
}

const foldTitle = (title: string): string => foldAccents(title.toLowerCase());

/** A folded title without its edition phrase, asides and trailing year, the last two kept beside it. */
function strippedTitle(title: string): {
  noYear: string;
  edition?: number | undefined;
  titleYear?: number | undefined;
} {
  const { rest: noEdition, edition } = splitEdition(foldTitle(title));
  // Parenthetical/bracketed asides ("(Special Edition)", "[print PDF]") never discriminate, but for a
  // volume number, which similarParts reads from the whole title.
  const paren = noEdition.search(/[([]/);
  const noParen = paren > 0 ? noEdition.slice(0, paren) : noEdition;
  const { rest: noYear, year: titleYear } = splitTrailingYear(noParen);
  return { noYear, edition, titleYear };
}

/**
 * The title part {@link similarParts} keys on, folded but with its symbols: no subtitle, edition, year
 * or leading article. A search for it also finds the Books whose titles carry none of those.
 */
export function bareTitle(title: string): string {
  const { noYear } = strippedTitle(title);
  const colon = noYear.indexOf(":");
  return collapseWs(colon > 0 ? noYear.slice(0, colon) : noYear)
    .replace(/^(the|a|an)\s+/, "")
    .replace(/[\s,;–—-]+$/, "");
}

/**
 * Split a book into its fuzzy key and edition signals. Accent-folded, letters/digits of
 * any script (#241), and the signs `+` and `#` of a title (#811); parentheticals dropped; edition
 * phrases and a trailing year moved to side fields so "NodeJS Design Patterns 3rd Edition 2020" keys
 * like "Node.js Design Patterns".
 *
 * Returns `undefined` when the title has no letters or digits left: such a book can't be
 * fuzzily compared, and keying it on authors alone groups unrelated books (#241).
 */
export function similarParts(book: CandidateBook): SimilarParts | undefined {
  const { noYear, edition, titleYear } = strippedTitle(book.title);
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
    volumeNumbers: volumeNumbers(foldTitle(book.title)),
  };
}

/**
 * Aggressive fuzzy grouping key: the {@link similarParts} key (main title + authors).
 * Deliberately lossy — "The Rust Programming Language" and "Rust Programming Language:
 * 2nd Edition" share it. The Duplicate rule (GLOSSARY: Duplicate) also respects edition signals.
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

/** True when two same-key parts carry no conflicting edition signal and no conflicting volume number. */
export function editionsCompatible(a: SimilarParts, b: SimilarParts): boolean {
  if (volumeNumbersConflict(a.volumeNumbers, b.volumeNumbers)) return false;
  if (differ(a.subtitle, b.subtitle) || differ(a.edition, b.edition) || differ(a.titleYear, b.titleYear)) {
    return false;
  }
  return a.pubYear === undefined || b.pubYear === undefined || Math.abs(a.pubYear - b.pubYear) < EDITION_YEAR_GAP;
}

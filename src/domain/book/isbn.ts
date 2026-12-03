// ISBN validation — checksum only, clean-room from the published ISBN-10/13 formulas
// (independent reimplementation, NOT ported from Calibre's GPL check_isbn). Reused by the
// quality report now and metadata recovery / isbn_tools later.

/**
 * What a book prints between the digits of an ISBN, as the inside of a regex character class: white
 * space, the ASCII hyphen, and the dashes typesetting uses for it (#308): U+2010 to U+2013, U+2212.
 */
export const ISBN_SEPARATORS = String.raw`\s\u2010-\u2013\u2212\-`;
const SEPARATOR = new RegExp(`[${ISBN_SEPARATORS}]`, "g");

/** Strip hyphens, dashes and spaces; upper-case the ISBN-10 check char 'X'. */
export function normalizeIsbn(raw: string): string {
  return raw.replaceAll(SEPARATOR, "").toUpperCase();
}

/** ISBN-10: Σ (i × digitᵢ) for i=1..10 ≡ 0 (mod 11); the last char may be 'X' = 10. */
export function isValidIsbn10(raw: string): boolean {
  const s = normalizeIsbn(raw);
  if (!/^\d{9}[\dX]$/.test(s)) return false;
  let sum = 0;
  for (let i = 0; i < 10; i++) {
    const c = s[i] ?? "";
    const v = c === "X" ? 10 : c.charCodeAt(0) - 48;
    sum += (i + 1) * v;
  }
  return sum % 11 === 0;
}

/** ISBN-13 (EAN-13): alternating ×1/×3 weights, total ≡ 0 (mod 10). */
export function isValidIsbn13(raw: string): boolean {
  const s = normalizeIsbn(raw);
  if (!/^\d{13}$/.test(s)) return false;
  let sum = 0;
  for (let i = 0; i < 13; i++) {
    const v = s.charCodeAt(i) - 48;
    sum += i % 2 === 0 ? v : v * 3;
  }
  return sum % 10 === 0;
}

/**
 * Normalize to ISBN-13: a valid ISBN-10 becomes "978" + its first 9 digits + a recomputed EAN-13
 * check digit (the published conversion). Anything else is returned normalized, unconverted.
 */
export function toIsbn13(raw: string): string {
  const s = normalizeIsbn(raw);
  if (s.length !== 10 || !isValidIsbn10(s)) return s;
  const body = `978${s.slice(0, 9)}`;
  let sum = 0;
  for (let i = 0; i < 12; i++) sum += (body.charCodeAt(i) - 48) * (i % 2 === 0 ? 1 : 3);
  return `${body}${(10 - (sum % 10)) % 10}`;
}

/** True if the value is a checksum-valid ISBN-10 or ISBN-13. */
export function isValidIsbn(raw: string): boolean {
  const s = normalizeIsbn(raw);
  if (s.length === 10) return isValidIsbn10(s);
  if (s.length === 13) return isValidIsbn13(s);
  return false;
}

/**
 * The ISBN-10 of a checksum-valid `978` ISBN-13 (#232): its nine digits after `978` plus a recomputed
 * mod-11 check character, `X` for 10. Undefined for anything else: a `979` ISBN-13 has no ISBN-10.
 */
export function toIsbn10(raw: string): string | undefined {
  const s = normalizeIsbn(raw);
  if (!s.startsWith("978") || !isValidIsbn13(s)) return undefined;
  const body = s.slice(3, 12);
  let sum = 0;
  for (let i = 0; i < 9; i++) sum += (i + 1) * (body.charCodeAt(i) - 48);
  // Weight 10 is -1 mod 11, so the check character is Σ i×dᵢ (i=1..9) mod 11.
  const check = sum % 11;
  return `${body}${check === 10 ? "X" : check}`;
}

/**
 * The form this server writes an `isbn` identifier in (ADR-0033): a checksum-valid ISBN as a bare
 * ISBN-13, an ISBN-10 converted; anything else exactly as given, since checking it is not ours.
 */
export function isbnToWrite(raw: string): string {
  return isValidIsbn(raw) ? toIsbn13(raw) : raw;
}

/**
 * Both forms of a checksum-valid ISBN, ISBN-13 first, without hyphens or spaces: an ISBN-10 and a
 * `978` ISBN-13 have two, a `979` ISBN-13 has one (ADR-0033). A search for either finds the Book.
 */
export function isbnForms(isbn: string): [string] | [string, string] {
  const isbn13 = toIsbn13(isbn);
  const isbn10 = toIsbn10(isbn13);
  return isbn10 === undefined ? [isbn13] : [isbn13, isbn10];
}

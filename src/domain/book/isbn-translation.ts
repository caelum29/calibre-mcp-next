// A translation's copyright page prints the original edition's ISBN next to its own (#305). These
// rules tell the two apart: a translation marker before an ISBN, "англ" after it, and the
// registration groups of the text's script.

import { toIsbn13 } from "./isbn.js";

/**
 * ISBN-13 prefixes of the registration groups that publish in Cyrillic script: Russia and the former
 * USSR (5), Kazakhstan (601), Ukraine (617, 966), Belarus (985). Add a group when a Library needs it.
 */
export const CYRILLIC_SCRIPT_GROUPS: readonly string[] = ["9785", "978601", "978617", "978966", "978985"];

// Phrases a copyright page puts before the original edition's ISBN. Not "Original title": it names a
// title, and the ISBN after it is often the translation's own (decided with Artem on 2026-12-04, #305).
const TRANSLATION_MARKERS = [
  "translation of",
  "translated from",
  "English edition of",
  "original edition",
  "Original English language edition",
  "перевод с",
  "переклад з",
  "оригинальное издание",
  "оригінальне видання",
];
// A line break may fall between the words of a marker; a letter may not follow it ("Перевод сделан").
const MARKER = new RegExp(
  `(?:${TRANSLATION_MARKERS.map((m) => m.split(" ").join(String.raw`\s+`)).join("|")})(?!\\p{L})`,
  "giu",
);
// Twice the longest marker, so one printed with a line break and an indent still fits the lookback;
// a marker spread wider is missed, which keeps an ISBN rather than dropping one.
const MARKER_LOOKBACK = 2 * Math.max(...TRANSLATION_MARKERS.map((m) => m.length));
/** Most characters from a marker's end to the ISBN's first digit. */
const MARKER_WINDOW = 200;
// A sentence end or a line break after an ISBN ends the list a marker names.
const LIST_END = /[\n\r]|\.\s/;
/** Most characters from an ISBN's end to the "англ" that marks it. */
const ENGLISH_MARK_REACH = 10;
const ENGLISH = "англ";
// "ISBN 978-1-… англ." or "(англ.)": the Russian copyright page's mark of the original's ISBN.
const ENGLISH_AFTER = new RegExp(String.raw`^[^\p{L}\p{N}]{0,${ENGLISH_MARK_REACH}}${ENGLISH}`, "iu");
const NOT_LETTERS = /\P{L}+/gu;
const NOT_CYRILLIC = /\P{Script=Cyrillic}+/gu;

/** Whether most letters of `text` are Cyrillic. Counted without an array: the text may be a whole book. */
export function isCyrillicText(text: string): boolean {
  const letters = text.replaceAll(NOT_LETTERS, "");
  return letters.replaceAll(NOT_CYRILLIC, "").length * 2 > letters.length;
}

/** Whether a checksum-valid ISBN, ISBN-10 or ISBN-13, belongs to a Cyrillic-script registration group. */
export function inCyrillicScriptGroup(isbn: string): boolean {
  const isbn13 = toIsbn13(isbn);
  return CYRILLIC_SCRIPT_GROUPS.some((group) => isbn13.startsWith(group));
}

/** Whether "англ" follows the ISBN ending at `end` within 10 characters, with no letter or digit between. */
export function followedByEnglishMark(text: string, end: number): boolean {
  return ENGLISH_AFTER.test(text.slice(end, end + ENGLISH_MARK_REACH + ENGLISH.length));
}

/**
 * Where the last translation marker ending at most {@link MARKER_WINDOW} characters before `start`
 * ends, or undefined when there is none.
 */
export function translationMarkerEnd(text: string, start: number): number | undefined {
  const from = Math.max(0, start - MARKER_WINDOW - MARKER_LOOKBACK);
  const ends = [...text.slice(from, start).matchAll(MARKER)].map((m) => from + m.index + m[0].length);
  const last = ends.at(-1);
  return last !== undefined && start - last <= MARKER_WINDOW ? last : undefined;
}

/** Whether the text between two ISBNs ends the list a translation marker names: a sentence end or a line break. */
export function endsMarkedList(between: string): boolean {
  return LIST_END.test(between);
}

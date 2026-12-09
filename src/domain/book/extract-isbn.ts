// Scan raw book text for ISBN candidates. Clean-room: an independent regex sweep (labeled
// ISBNs first, then bare 10/13-digit runs) filtered by the checksum validators in
// curation/isbn.ts — NOT a port of Calibre's GPL ISBN extraction. The checksum is the real
// filter: a random digit run almost never passes ISBN-10/13 validation.
//
// Ranking/guards mirror the *behaviour* of the kiwidude Extract-ISBN plugin (algorithm only,
// reimplemented): prefer ISBN-13 over ISBN-10, require a real Bookland prefix (977/978/979) on
// 13-digit runs, and reject all-same-digit runs (e.g. "1111111111" — which DOES pass the
// ISBN-10 checksum). Labeled-first stays the primary key; the 13-over-10 preference is secondary.
// ISBNs in publisher ad/catalog listings (other books' entries) are dropped (#198).
// A run that takes in a number next to the ISBN is cut at its separators (#308).
// A translation's copyright page prints the original edition's ISBN: it is dropped after a
// translation marker, and Cyrillic text ranks ISBNs of a Cyrillic-script group first (#305).
// An ISBN in an online library's catalog URL names another book and is dropped (#306).

import { ISBN_SEPARATORS as SEP, isValidIsbn, normalizeIsbn } from "./isbn.js";
import {
  endsMarkedList,
  followedByEnglishMark,
  inCyrillicScriptGroup,
  isCyrillicText,
  translationMarkerEnd,
} from "./isbn-translation.js";

// Labeled: "ISBN", optional "-13"/"13", optional colon, then a digit/separator run.
const LABELED = new RegExp(String.raw`ISBN(?:[${SEP}]?1[03])?\s*:?\s*([0-9][0-9${SEP}]{8,18}[0-9Xx])`, "gi");
// Bare: an optional 978/979 prefix + a separator-tolerant 10/13-ish run at a word boundary.
const bareRun = (sep: string): RegExp =>
  new RegExp(String.raw`\b((?:97[89][${sep}]?)?[0-9][0-9${sep}]{8,16}[0-9Xx])\b`, "g");
// A bare match is taken as it is only with ASCII hyphens and spaces: a Unicode dash would join a year
// or page range into a checksum-valid ISBN-10. An ISBN-13 is cut from a run with any separator (#308).
const BARE = bareRun(String.raw`\s-`);
const BARE_ANY_DASH = bareRun(SEP);
// The whole run around a match (#308), ending with a whole digit group. It is longer than one ISBN:
// a match is cut at a fixed length, which may be the middle of an ISBN printed after a number, and a
// copyright page may print both forms on one line. Bounded, so a number table adds few candidates.
const WHOLE_RUN = new RegExp(String.raw`[0-9][0-9${SEP}]{8,38}[0-9Xx]\b`, "y");
const DIGIT_GROUP = /[0-9Xx]+/g;
// Bookland / ISSN prefixes that a legitimate ISBN-13 begins with (kiwidude default set). This
// default covers every ISBN in circulation; the `prefixes` option on extractIsbns is an internal
// test/future seam (a new GS1 prefix is a decades-away, one-line change), not a user-facing knob.
export const DEFAULT_ISBN13_PREFIXES: ReadonlySet<string> = new Set(["977", "978", "979"]);
// Publisher ad pages ("You May Be Interested In…") list other titles as
// "(218 pages) ISBN: 9781680502442 $45.95" — a page count just before the ISBN marks an ad (#198).
const AD_PAGE_COUNT = /\(\d+\s*pages?\)[^\n]{0,30}$/i;
const AD_LOOKBEHIND = 40;
// A price right after the ISBN. One alone is a back cover; two in a short window is a catalog.
const PRICE_AFTER = /^\s{0,3}[$€£]\s?\d/;
const CATALOG_WINDOW = 1500;
// An online library's catalog URL ("oreilly.com/library/view/<slug>/<ISBN>/") cites another book
// (#306). Other URLs keep their ISBN: publishers link the Book's own page ("apress.com/<ISBN>").
const CATALOG_URL_BEFORE = /(?::\/\/|www\.|[a-z0-9-]\.[a-z]{2,}(?=\/))\S*\/library\/view\/[^\s/]+\/$/i;
const CATALOG_URL_LOOKBEHIND = 300;
// The segment ends at the ISBN: the path, query or fragment goes on, or the URL ends, maybe with a
// sentence's punctuation before the white space ("… see oreilly.com/library/view/<slug>/<ISBN>.").
const CATALOG_URL_END = /[/?#]|[.,;:!)\]]*(?:\s|$)/y;

/** Tuning knobs for {@link extractIsbns}. */
export interface ExtractIsbnOptions {
  /** Allowed 3-digit ISBN-13 prefixes; defaults to the Bookland set (977/978/979). */
  prefixes?: Iterable<string>;
  /**
   * Trust only explicitly labeled "ISBN …" matches, skipping bare digit runs. Bare runs risk
   * false positives so the caller caps them to front/tail slices; a labeled token is safe to
   * sweep across the whole book (see app/isbn-scan.ts's middle sweep).
   */
  labeledOnly?: boolean;
}

/** An ISBN the scan found: whether an "ISBN" label preceded it, and the text around it (Book text, untrusted). */
export interface IsbnCandidate {
  /** Normalized, ISBN-10 or ISBN-13. */
  isbn: string;
  labeled: boolean;
  snippet: string;
}

interface Candidate {
  isbn: string;
  start: number;
  end: number;
  labeled: boolean;
  /** In a registration group of the text's script (#305). */
  scriptGroup: boolean;
  isbn13: boolean;
}

/**
 * A normalized ISBN is plausible if it's checksum-valid AND not a degenerate run. Guards on top
 * of the checksum: all-same-digit strings pass the ISBN-10 checksum but are never real, and a
 * 13-digit run must carry an allowed prefix (Bookland 977/978/979 by default) to be an ISBN
 * rather than a stray EAN. Bare (unlabeled) runs of only 0/1 digits are rejected as binary data.
 */
function plausibleIsbn(norm: string, prefixes: ReadonlySet<string>, labeled: boolean): boolean {
  if (norm.length !== 10 && norm.length !== 13) return false;
  if (/^(\d)\1+$/.test(norm)) return false; // 1111111111 / 0000000000 etc.
  // Bare 0/1-only runs are binary exercise data (nibble groups stitched by BARE), not ISBNs (#445).
  if (!labeled && /^[01]+$/.test(norm)) return false;
  if (norm.length === 13 && !prefixes.has(norm.slice(0, 3))) return false;
  return isValidIsbn(norm);
}

/** A plausible ISBN and where it is printed in the text. */
interface Found {
  isbn: string;
  start: number;
  end: number;
}

/** Whether two ISBNs share no digit of the text. */
const apart = (a: Found, b: Found): boolean => a.end <= b.start || a.start >= b.end;

/** How a run is judged: the allowed ISBN-13 prefixes, and whether an "ISBN" label precedes it. */
interface RunRules {
  prefixes: ReadonlySet<string>;
  labeled: boolean;
}

/** Every sequence of whole adjacent digit groups of the run at `start` with that many digits. */
function groupSequences(run: string, start: number, digits: number): Found[] {
  const groups = [...run.matchAll(DIGIT_GROUP)];
  return groups.flatMap((first, i) => {
    let count = 0;
    for (const group of groups.slice(i)) {
      count += group[0].length;
      if (count < digits) continue;
      const end = group.index + group[0].length;
      const isbn = normalizeIsbn(run.slice(first.index, end));
      return count === digits ? [{ isbn, start: start + first.index, end: start + end }] : [];
    }
    return [];
  });
}

/**
 * The ISBNs inside the run at `start`, for a match that is no ISBN itself (#308): sequences of whole
 * digit groups with 13 digits, then with 10. The digits of an ISBN-13 are not read again, so its tail
 * and a page number never make an ISBN-10. No ISBN-10 is cut from a bare run (a number table gives a
 * checksum-valid one about one time in eleven), nor from a run of exactly 13 digits, which is one
 * number with a wrong check digit and not an ISBN with a neighbour.
 */
function cutRun(text: string, start: number, { prefixes, labeled }: RunRules): Found[] {
  WHOLE_RUN.lastIndex = start;
  const run = WHOLE_RUN.exec(text)?.[0] ?? "";
  const ofLength = (digits: number): Found[] =>
    groupSequences(run, start, digits).filter((s) => plausibleIsbn(s.isbn, prefixes, labeled));
  const isbn13s = ofLength(13);
  if (!labeled || normalizeIsbn(run).length === 13) return isbn13s;
  const isbn10s = ofLength(10).filter((ten) => isbn13s.every((f) => apart(ten, f)));
  return [...isbn13s, ...isbn10s];
}

/**
 * ISBNs that sit in another title's ad/catalog entry: preceded by a "(NNN pages)" count, or
 * price-tagged next to another distinct price-tagged ISBN within CATALOG_WINDOW chars.
 */
function adIsbns(matches: Found[], text: string): Set<string> {
  const ads = new Set<string>();
  const priced: { isbn: string; start: number }[] = [];
  for (const m of matches) {
    if (AD_PAGE_COUNT.test(text.slice(Math.max(0, m.start - AD_LOOKBEHIND), m.start))) ads.add(m.isbn);
    if (PRICE_AFTER.test(text.slice(m.end, m.end + 15))) priced.push(m);
  }
  for (const a of priced) {
    if (priced.some((b) => b.isbn !== a.isbn && Math.abs(b.start - a.start) <= CATALOG_WINDOW)) ads.add(a.isbn);
  }
  return ads;
}

/** Whether `m` is the ISBN segment of an online library's catalog URL (#306). */
function inCatalogUrl(m: Found, text: string): boolean {
  CATALOG_URL_END.lastIndex = m.end;
  return (
    CATALOG_URL_END.test(text) &&
    CATALOG_URL_BEFORE.test(text.slice(Math.max(0, m.start - CATALOG_URL_LOOKBEHIND), m.start))
  );
}

/** ISBNs that a catalog URL names, dropped wherever they appear like an ad ISBN (#306). */
const catalogUrlIsbns = (matches: Found[], text: string): Set<string> =>
  new Set(matches.flatMap((m) => (inCatalogUrl(m, text) ? [m.isbn] : [])));

/**
 * Whether a translation marker names `m` (#305): `m` is the first ISBN after the marker, or listed
 * with it ("ISBN 0-…, ISBN 978-0-…"). A sentence end or a line break ends the list, since the
 * translation's own ISBN often follows on the next line.
 */
function namedByMarker(m: Found, ordered: readonly Found[], text: string): boolean {
  const markerEnd = translationMarkerEnd(text, m.start);
  if (markerEnd === undefined) return false;
  const [first, ...rest] = ordered.filter((o) => o.start >= markerEnd && o.end <= m.start);
  let previous = first;
  for (const next of [...rest, m]) {
    if (previous && endsMarkedList(text.slice(previous.end, next.start))) return false;
    previous = next;
  }
  return true;
}

/**
 * ISBNs a translation prints for its original edition (#305), dropped wherever they appear: a
 * wrong ISBN written to a Book is worse than none. An ISBN of the text's own script group is never
 * one: Russian bibliographic blocks credit the translator ("перевод с английского …") just before
 * the book's own ISBN.
 */
function originalIsbns(matches: Found[], text: string, ownScript: (isbn: string) => boolean): Set<string> {
  const ordered = matches.toSorted((a, b) => a.start - b.start);
  const isOriginalEdition = (m: Found): boolean =>
    !ownScript(m.isbn) && (followedByEnglishMark(text, m.end) || namedByMarker(m, ordered, text));
  return new Set(matches.flatMap((m) => (isOriginalEdition(m) ? [m.isbn] : [])));
}

/** What `read` finds in each match of `re`, in order of appearance. */
function scan(text: string, re: RegExp, read: (match: Found) => Found[]): Found[] {
  return [...text.matchAll(re)].flatMap((m) => {
    const digits = m[1] ?? "";
    // Measure from the ISBN digits themselves, so a "ISBN:" label sits inside the lookbehind.
    const start = m.index + m[0].lastIndexOf(digits);
    return read({ isbn: normalizeIsbn(digits), start, end: start + digits.length });
  });
}

/**
 * The ISBNs without a label: an ISBN-13 wherever its digits are whole groups of a run, and an exact
 * match of `BARE` that shares no digit with an ISBN-13 already found, here or in `labeledIsbns`.
 */
function bareIsbns(text: string, prefixes: ReadonlySet<string>, labeledIsbns: Found[]): Found[] {
  const isbn13s = scan(text, BARE_ANY_DASH, (m) => cutRun(text, m.start, { prefixes, labeled: false }));
  const exact = scan(text, BARE, (m) => (plausibleIsbn(m.isbn, prefixes, false) ? [m] : []));
  const taken = [...labeledIsbns, ...isbn13s].filter((f) => f.isbn.length === 13);
  return [...isbn13s, ...exact.filter((e) => taken.every((f) => apart(e, f)))];
}

/**
 * Extract unique, plausible ISBNs from `text`. Ranked labeled-first, then, when most of the text's
 * letters are Cyrillic, an ISBN of a Cyrillic-script group (#305), then ISBN-13 before ISBN-10, then
 * by appearance. Returns normalized (hyphen/space-stripped, upper-case X)
 * ISBN-10/13 strings, up to `limit`. `opts` tunes the allowed prefixes and labeled-only scanning.
 * ISBNs from ad/catalog listings (another book's entry), catalog URLs, and a translation's
 * original edition, are dropped wherever they appear.
 */
export function extractIsbns(text: string, limit = 5, opts: ExtractIsbnOptions = {}): string[] {
  return rankedCandidates(text, opts)
    .slice(0, limit)
    .map((c) => c.isbn);
}

/** The text each side of an ISBN a snippet shows. */
const SNIPPET_CONTEXT = 40;

/**
 * Like {@link extractIsbns}, with the label flag and a snippet of the text around each ISBN: 40
 * characters each side, white space collapsed. Same ranking and limit.
 */
export function scanIsbns(text: string, limit = 5, opts: ExtractIsbnOptions = {}): IsbnCandidate[] {
  return rankedCandidates(text, opts)
    .slice(0, limit)
    .map(({ isbn, labeled, start, end }) => ({
      isbn,
      labeled,
      snippet: text
        .slice(Math.max(0, start - SNIPPET_CONTEXT), end + SNIPPET_CONTEXT)
        .replaceAll(/\s+/g, " ")
        .trim(),
    }));
}

/** Every unique plausible ISBN of `text`, best first. */
function rankedCandidates(text: string, opts: ExtractIsbnOptions): Candidate[] {
  const prefixes = opts.prefixes ? new Set(opts.prefixes) : DEFAULT_ISBN13_PREFIXES;
  const labeledIsbns = scan(text, LABELED, (m) =>
    plausibleIsbn(m.isbn, prefixes, true) ? [m] : cutRun(text, m.start, { prefixes, labeled: true }),
  );
  const bare = opts.labeledOnly ? [] : bareIsbns(text, prefixes, labeledIsbns);
  const matches = [
    ...labeledIsbns.map((f) => ({ ...f, labeled: true })),
    ...bare.map((f) => ({ ...f, labeled: false })),
  ];
  const cyrillic = matches.length > 0 && isCyrillicText(text);
  const ownScript = (isbn: string): boolean => cyrillic && inCyrillicScriptGroup(isbn);
  const dropped = new Set([
    ...adIsbns(matches, text),
    ...catalogUrlIsbns(matches, text),
    ...originalIsbns(matches, text, ownScript),
  ]);
  const seen = new Set<string>();
  const candidates: Candidate[] = [];
  for (const m of matches) {
    if (dropped.has(m.isbn) || seen.has(m.isbn)) continue;
    seen.add(m.isbn);
    candidates.push({
      isbn: m.isbn,
      start: m.start,
      end: m.end,
      labeled: m.labeled,
      scriptGroup: ownScript(m.isbn),
      isbn13: m.isbn.length === 13,
    });
  }
  // Stable sort (V8): labeled, then the script's group, then 13 beats 10; appearance kept within ties.
  candidates.sort(
    (a, b) =>
      Number(b.labeled) - Number(a.labeled) ||
      Number(b.scriptGroup) - Number(a.scriptGroup) ||
      Number(b.isbn13) - Number(a.isbn13),
  );
  return candidates;
}

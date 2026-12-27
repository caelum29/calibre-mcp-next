// Passages: where a query matches inside one Book text (calibre-mcp #637). Literal and keyword
// matching compare case-folded text and give the regex engine no query, so none can backtrack; regex
// matches come from the RegexScanner port. Both stop at MAX_MATCHES by one rule (#387): the first
// MAX_MATCHES in text order, and whether another follows. Offsets are UTF-16 indexes into the
// Book text, the ones calibre_read_book's offset takes. Pure.

/** One match: where it starts in the Book text and how long it is, in UTF-16 code units. */
export interface TextMatch {
  index: number;
  length: number;
}

/** A Passage as the tool reports it: its offset for calibre_read_book and a short excerpt. */
export type Passage = { offset: number; excerpt: string };

/** How a query matches: a phrase, all of its words close together, or a regular expression. */
export const PASSAGE_MODES = ["literal", "keyword", "regex"] as const;

/** One of {@link PASSAGE_MODES}. */
export type PassageMode = (typeof PASSAGE_MODES)[number];

/** Most matches a search collects; a query that matches more says so instead of counting on. */
export const MAX_MATCHES = 1000;

/** How close together, in characters, a keyword query's words must be. */
export const KEYWORD_SPAN = 200;

/** Context an excerpt keeps before its match, and after it when FROM_MATCH leaves room. */
const BEFORE = 60;
const AFTER = 140;

/**
 * Most characters an excerpt takes from its match's start on: a greedy regex or a long query can
 * match the rest of the Book. A keyword match spans at most KEYWORD_SPAN, so it keeps all of AFTER.
 */
const FROM_MATCH = KEYWORD_SPAN + AFTER;

/** The first MAX_MATCHES matches of a search, and whether another match follows them. */
export interface PassageMatches {
  matches: TextMatch[];
  more: boolean;
}

/**
 * A literal or keyword query's matches in a Book text, by the RegexScanner's rule: the first
 * MAX_MATCHES in text order, and `more` when another follows. A query with no words matches nothing.
 */
export function findPassages(text: string, query: string, mode: Exclude<PassageMode, "regex">): PassageMatches {
  const words = query.split(/\s+/).filter(Boolean);
  if (words.length === 0) return { matches: [], more: false };
  const folded = fold(text);
  const needles = words.map(fold);
  const found = mode === "keyword" ? keywordSpans(folded, needles) : phraseSpans(folded, needles.join(" "));
  return firstMatches(found);
}

/** The first MAX_MATCHES of `found`, reading one past them only to tell whether there are more. */
function firstMatches(found: Iterable<TextMatch>): PassageMatches {
  const matches: TextMatch[] = [];
  for (const match of found) {
    if (matches.length === MAX_MATCHES) return { matches, more: true };
    matches.push(match);
  }
  return { matches, more: false };
}

/**
 * Lower case that keeps every offset: a character whose lower case is longer (İ → i̇) stays as it
 * is, so an index into the folded text is an index into the Book text.
 */
function fold(text: string): string {
  let out = "";
  for (const char of text) {
    const lower = char.toLowerCase();
    out += lower.length === char.length ? lower : char;
  }
  return out;
}

/** Every occurrence of a non-empty `needle`, in text order, without overlaps, found as they are read. */
function* occurrences(haystack: string, needle: string): Generator<TextMatch, void> {
  for (let at = haystack.indexOf(needle); at !== -1; at = haystack.indexOf(needle, at + needle.length)) {
    yield { index: at, length: needle.length };
  }
}

/**
 * Every occurrence of `phrase`, its words one space apart, wherever the text has any whitespace
 * between them: a PDF's text keeps the page's line breaks. A match is as long as the text it
 * covers, not as the phrase.
 */
function* phraseSpans(folded: string, phrase: string): Generator<TextMatch, void> {
  const originalAt = originalIndexes(folded);
  for (const { index, length } of occurrences(folded.replaceAll(/\s+/g, " "), phrase)) {
    const start = originalAt(index);
    yield { index: start, length: originalAt(index + length - 1) + 1 - start };
  }
}

/**
 * Takes an index of `text` with each whitespace run as one space back to `text`. Ask it for
 * non-space characters only, in rising order: it reads each run once.
 */
function originalIndexes(text: string): (at: number) => number {
  // only a run of two or more moves what follows it
  const runs = text.matchAll(/\s{2,}/g);
  let run = pull(runs);
  let shift = 0;
  return (at) => {
    while (run !== undefined && run.index - shift < at) {
      shift += run[0].length - 1;
      run = pull(runs);
    }
    return at + shift;
  };
}

/** A word's occurrence, tagged with which query word it is. */
interface Hit {
  word: number;
  index: number;
  end: number;
}

/**
 * Each spot where every word occurs within KEYWORD_SPAN characters, from the first of them to the
 * end of the last, in text order, without overlaps. Reads the words' occurrences only as far as
 * the spans asked for so far need them.
 */
function* keywordSpans(folded: string, words: string[]): Generator<TextMatch> {
  const hitAt = buffered(hitsInOrder(folded, words));
  let from = 0;
  for (let i = 0, start = hitAt(0); start !== undefined; start = hitAt(++i)) {
    if (start.index < from) continue;
    const end = spanEnd(hitAt, i, words.length);
    if (end === undefined) continue;
    yield { index: start.index, length: end - start.index };
    from = end;
  }
}

/** Where one query word's occurrences have been read to: the next one, not yet merged. */
interface WordCursor {
  word: number;
  source: Iterator<TextMatch, void>;
  head: TextMatch | undefined;
}

/** Every word's occurrences merged in text order; at one index, the earlier query word first. */
function* hitsInOrder(folded: string, words: string[]): Generator<Hit, void> {
  const cursors = words.map((w, word): WordCursor => {
    const source = occurrences(folded, w);
    return { word, source, head: pull(source) };
  });
  for (let cursor = nearest(cursors); cursor?.head !== undefined; cursor = nearest(cursors)) {
    const { word, head } = cursor;
    yield { word, index: head.index, end: head.index + head.length };
    cursor.head = pull(cursor.source);
  }
}

/** The next item of `source`, or undefined past its end. */
function pull<T>(source: Iterator<T, void>): T | undefined {
  const next = source.next();
  return next.done === true ? undefined : next.value;
}

/** The cursor whose next occurrence comes first, the earlier word on a tie; undefined when none is left. */
function nearest(cursors: WordCursor[]): WordCursor | undefined {
  let best: WordCursor | undefined;
  for (const cursor of cursors) {
    const at = cursor.head?.index;
    if (at !== undefined && (best?.head === undefined || at < best.head.index)) best = cursor;
  }
  return best;
}

/** Reads `source` only as far as asked: item `i`, or undefined past its end. */
function buffered<T>(source: Iterator<T, void>): (i: number) => T | undefined {
  const seen: T[] = [];
  return (i) => {
    while (seen.length <= i) {
      const next = pull(source);
      if (next === undefined) break;
      seen.push(next);
    }
    return seen[i];
  };
}

/** Where the run of hits from `i` has seen every word, if it does so within KEYWORD_SPAN. */
function spanEnd(hitAt: (i: number) => Hit | undefined, i: number, wordCount: number): number | undefined {
  const start = hitAt(i)?.index ?? 0;
  const seen = new Set<number>();
  let end = 0;
  for (let j = i, hit = hitAt(j); hit !== undefined; hit = hitAt(++j)) {
    if (hit.end - start > KEYWORD_SPAN) return undefined;
    seen.add(hit.word);
    end = Math.max(end, hit.end);
    if (seen.size === wordCount) return end;
  }
  return undefined;
}

/** The Passage of a match: its offset, and its excerpt on one line with … where it was cut. */
export function passageAt(text: string, match: TextMatch): Passage {
  const from = Math.max(0, match.index - BEFORE);
  const to = Math.min(text.length, match.index + Math.min(match.length + AFTER, FROM_MATCH));
  const excerpt = `${from > 0 ? "…" : ""}${text.slice(from, to)}${to < text.length ? "…" : ""}`;
  return { offset: match.index, excerpt: excerpt.replaceAll(/\s+/g, " ") };
}

// Passages: where a query matches inside one Book text (calibre-mcp #637). Literal and keyword
// matching compare case-folded text without the regex engine, so no query can backtrack; regex
// matches come from the RegexScanner port. Offsets are UTF-16 indexes into the Book text, the
// ones calibre_read_book's offset takes. Pure.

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

/** The first MAX_MATCHES matches of a search, and whether another match follows them. */
export interface PassageMatches {
  matches: TextMatch[];
  more: boolean;
}

/** A literal or keyword query's matches in a Book text, capped at MAX_MATCHES. */
export function findPassages(text: string, query: string, mode: Exclude<PassageMode, "regex">): PassageMatches {
  throw new Error(`findPassages: not implemented (${mode} ${query} in ${text.length} chars)`);
}

/** Context an excerpt keeps before and after its match. */
const BEFORE = 60;
const AFTER = 140;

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

/** Every occurrence of `phrase`, case-insensitive, in text order, without overlaps. */
export function findLiteral(text: string, phrase: string): TextMatch[] {
  if (phrase === "") return [];
  return occurrences(fold(text), fold(phrase), MAX_MATCHES + 1);
}

function occurrences(haystack: string, needle: string, max: number): TextMatch[] {
  const found: TextMatch[] = [];
  for (
    let at = haystack.indexOf(needle);
    at !== -1 && found.length < max;
    at = haystack.indexOf(needle, at + needle.length)
  ) {
    found.push({ index: at, length: needle.length });
  }
  return found;
}

/** A word's occurrence, tagged with which query word it is. */
interface Hit {
  word: number;
  index: number;
  end: number;
}

/**
 * Each spot where every word occurs within KEYWORD_SPAN characters, from the first of them to the
 * end of the last, in text order, without overlaps.
 */
export function findKeywords(text: string, words: string[]): TextMatch[] {
  const folded = fold(text);
  const hits: Hit[] = words
    .flatMap((w, word) =>
      occurrences(folded, fold(w), Number.MAX_SAFE_INTEGER).map((m) => ({
        word,
        index: m.index,
        end: m.index + m.length,
      })),
    )
    .sort((a, b) => a.index - b.index);
  const found: TextMatch[] = [];
  let from = 0;
  for (const [i, start] of hits.entries()) {
    if (start.index < from || found.length > MAX_MATCHES) continue;
    const end = spanEnd(hits, i, words.length);
    if (end === undefined) continue;
    found.push({ index: start.index, length: end - start.index });
    from = end;
  }
  return found;
}

/** Where the run of hits from `i` has seen every word, if it does so within KEYWORD_SPAN. */
function spanEnd(hits: Hit[], i: number, wordCount: number): number | undefined {
  const start = hits[i]?.index ?? 0;
  const seen = new Set<number>();
  let end = 0;
  for (let j = i; j < hits.length; j++) {
    const hit = hits[j];
    if (hit === undefined || hit.end - start > KEYWORD_SPAN) return undefined;
    seen.add(hit.word);
    end = Math.max(end, hit.end);
    if (seen.size === wordCount) return end;
  }
  return undefined;
}

/** The Passage of a match: its offset, and its excerpt on one line with … where it was cut. */
export function passageAt(text: string, match: TextMatch): Passage {
  const from = Math.max(0, match.index - BEFORE);
  const to = Math.min(text.length, match.index + match.length + AFTER);
  const excerpt = `${from > 0 ? "…" : ""}${text.slice(from, to)}${to < text.length ? "…" : ""}`;
  return { offset: match.index, excerpt: excerpt.replaceAll(/\s+/g, " ") };
}

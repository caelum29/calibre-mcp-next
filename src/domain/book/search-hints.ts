// The Search hints of an expression (GLOSSARY, ADR-0042): lines a result adds when the expression
// probably does not mean what the agent intended. It is still sent and answered. Pure.
import { oneLine } from "../kernel/one-line.js";
import {
  expressionTokens,
  locationTerms,
  superQuotedValues,
  UNCLOSED_QUOTE,
  type LocationTerm,
} from "./search-expression.js";

/**
 * The search terms every Library has: those of Calibre's built-in Fields, and `all`, `search`, `vl`
 * and `template`, which Calibre adds itself (9.20).
 */
export const STANDARD_SEARCH_TERMS: readonly string[] = [
  ..."title title_sort authors author author_sort tags tag series series_index series_sort".split(" "),
  ..."publisher pubdate date last_modified rating languages language identifiers identifier isbn".split(" "),
  ..."comments comment formats format cover id uuid size pages marked ondevice in_tag_browser".split(" "),
  ..."all search vl template".split(" "),
];
const STANDARD = new Set(STANDARD_SEARCH_TERMS);

/** Words an agent writes that Calibre lacks, and the Field each means. `date` is when a Book was added. */
const ALIASES = new Map([
  ["year", "pubdate"],
  ["published", "pubdate"],
  ["publication", "pubdate"],
  ["genre", "tags"],
  ["subject", "tags"],
  ["topic", "tags"],
  ["added", "date"],
  ["lang", "languages"],
]);

/** English words an agent writes around a topic; Calibre wants each one in the Book's metadata. */
const FILLER_WORDS = new Set(
  "books book about on the a an of for with find show me my all any some that which".split(" "),
);

/** What a hint lists when no name is near the word. */
const MAIN_FIELDS = "title authors tags series publisher pubdate date rating languages identifiers comments".split(" ");

const NEAREST = 3;

/** An odd number of `"` not escaped with a backslash: one quote is never closed. */
function hasUnclosedQuote(query: string): boolean {
  return (query.match(/(?<!\\)"/g) ?? []).length % 2 === 1;
}

/**
 * A hint for a search that found no Book. Calibre 9.19 does not refuse an unclosed quote: it
 * searches the rest of the expression literally, so a typo looks like an empty result.
 */
export function searchHint(query: string, total: number): string | null {
  if (total > 0 || !hasUnclosedQuote(query)) return null;
  return `The expression has an unclosed quote ("), so Calibre searched the rest of it literally. Closed at the end, it reads ${oneLine(query)}"`;
}

/** The terms of `query` whose word is not among `known`, each word once, in any case as Calibre compares. */
function unknownTerms(query: string, known: ReadonlySet<string>): LocationTerm[] {
  const unknown = new Map<string, LocationTerm>();
  for (const found of locationTerms(query)) {
    const word = found.word.toLowerCase();
    if (!known.has(word) && !unknown.has(word)) unknown.set(word, found);
  }
  return [...unknown.values()];
}

/** The edits between two words: Levenshtein, but a swap of two adjacent letters counts as one (OSA). */
function editsBetween(a: string, b: string): number {
  let twoBack: number[] = [];
  let previous = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i += 1) {
    const row = [i];
    for (let j = 1; j <= b.length; j += 1) {
      const substituted = (previous[j - 1] ?? 0) + (a[i - 1] === b[j - 1] ? 0 : 1);
      const swapped = a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1] ? (twoBack[j - 2] ?? 0) + 1 : Infinity;
      row.push(Math.min(substituted, swapped, (previous[j] ?? 0) + 1, (row[j - 1] ?? 0) + 1));
    }
    twoBack = previous;
    previous = row;
  }
  return previous[b.length] ?? 0;
}

/** The most edits between a word and the term it was probably meant to be: a short word is near anything. */
function typoEdits(word: string): number {
  if (word.length <= 2) return 0;
  return word.length <= 4 ? 1 : 2;
}

/** Up to NEAREST terms the word may have meant: its alias, then the closest spellings. */
function nearestTerms(word: string, terms: ReadonlySet<string>): string[] {
  const alias = ALIASES.get(word);
  const budget = typoEdits(word);
  const spelled = [...terms]
    .flatMap((term) => {
      // This server refuses a template search, so it never points at one.
      const edits = term === "template" ? Infinity : editsBetween(word, term);
      return edits <= budget ? [{ term, edits }] : [];
    })
    .toSorted((a, b) => a.edits - b.edits)
    .map(({ term }) => term);
  const names = [...new Set(alias === undefined ? spelled : [alias, ...spelled])];
  // `author` beside `authors` names one built-in Field twice; two columns of the Library are two.
  return names.filter((name) => !(STANDARD.has(name) && names.includes(`${name}s`))).slice(0, NEAREST);
}

const asTerms = (names: readonly string[]): string => names.map((name) => `${oneLine(name)}:`).join(", ");

function unknownFieldHint({ word, term }: LocationTerm, terms: ReadonlySet<string>): string {
  const near = nearestTerms(word.toLowerCase(), terms);
  const advice = near.length > 0 ? `Nearest: ${asTerms(near)}.` : `The main Fields are ${asTerms(MAIN_FIELDS)}.`;
  // Calibre drops the triple quotes of a super-quoted value before it searches.
  const searched = oneLine(term.replaceAll('"""', ""));
  return `\`${oneLine(word)}:\` is not a Field this server can see, so Calibre searched "${searched}" as text in every Field. ${advice}`;
}

/** Whether `query` names a word that only the Library can say is a Field. */
export function needsLibraryTerms(query: string): boolean {
  return unknownTerms(query, STANDARD).length > 0;
}

/**
 * A hint for a search that found no Book with `\\` in a super-quoted regex (#465): Calibre reads the
 * value unchanged, so the regex gets both backslashes, where a quoted value would have lost one.
 */
function superQuotedHint(query: string, total: number): string | null {
  if (total > 0) return null;
  const doubled = superQuotedValues(query).some((value) => value.startsWith("~") && value.includes(String.raw`\\`));
  if (!doubled) return null;
  return String.raw`Inside """…""" one backslash is enough: Calibre reads the value unchanged, so \\ there matches a backslash. Write \( there, not \\(.`;
}

/**
 * A hint for a search with no Field term whose plain words include filler words (#466): Calibre
 * wants each in a Book's metadata, so they narrow the result at any total. A quoted phrase and
 * anything after an unclosed quote are values, not plain words.
 */
function fillerWordsHint(query: string): string | null {
  if (locationTerms(query).length > 0) return null;
  const tokens = expressionTokens(query);
  const unclosed = tokens.findIndex(({ text }) => text === UNCLOSED_QUOTE);
  const words = tokens.slice(0, unclosed === -1 ? tokens.length : unclosed).map(({ text }) => text.toLowerCase());
  const found = [...new Set(words.filter((word) => FILLER_WORDS.has(word)))];
  if (found.length === 0) return null;
  const names = found.map((word) => `\`${word}\``).join(", ");
  return `Every word must appear somewhere in a Book's metadata, so ${names} narrowed this search. Drop them, or search inside Book text with calibre_search_full_text.`;
}

/** The hint of each word of `query` that names none of `libraryTerms` or the standard terms. */
function unknownFieldHints(query: string, libraryTerms: readonly string[]): string[] {
  const terms = new Set([...STANDARD_SEARCH_TERMS, ...libraryTerms].map((term) => term.toLowerCase()));
  return unknownTerms(query, terms).map((found) => unknownFieldHint(found, terms));
}

/**
 * The Search hints of an expression that matched `total` Books, in their fixed order: the unclosed
 * quote, each word that names no Field, a doubled backslash in a super-quoted regex, then filler
 * words (not for a write Selection: `fillerWords: false`). Without `libraryTerms` (not needed, or
 * their read failed) no word is hinted: it may be a custom column or a user category.
 */
export function searchHints(
  { query, total }: { query: string; total: number },
  libraryTerms?: readonly string[],
  { fillerWords = true }: { fillerWords?: boolean } = {},
): string[] {
  const unknown = libraryTerms === undefined ? [] : unknownFieldHints(query, libraryTerms);
  return [
    searchHint(query, total),
    ...unknown,
    superQuotedHint(query, total),
    fillerWords ? fillerWordsHint(query) : null,
  ].filter((hint) => hint !== null);
}

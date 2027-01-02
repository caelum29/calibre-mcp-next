// The lexical-leak guard of the no-overlap-paraphrase queries: which words a query shares with a text,
// counted with the stems and the MATCH expression the keyword half uses.

import { createSnowballStemmer } from "../../../src/adapters/matching/snowball-stemmer.js";
import { STOPWORDS } from "../../../src/domain/language/packs.js";
import { queryStemmedTokens, stemmedTokens } from "../../../src/domain/language/stem-text.js";
import { identifiersOf, keywordMatch } from "../../../src/domain/ranking/keyword-match.js";

const MIN_TERM_CHARS = 3;
// a word as the raw column of the Index holds it: identifiers match there
const RAW_TOKEN = /[\p{L}\p{N}\p{M}_+#.-]+/gu;

const stemmer = createSnowballStemmer();

const stemsOf = (text: string): string[] => Array.from(stemmedTokens(text, stemmer), ({ stem }) => stem);

/** Distinct content stems of `query`, in query order: no stop words, no stems under three characters. */
function contentStems(query: string): string[] {
  const stems = Array.from(stemmedTokens(query, stemmer))
    .filter(({ stem, index, length }) => {
      const raw = query
        .slice(index, index + length)
        .toLowerCase()
        .replaceAll("ё", "е");
      return !STOPWORDS.has(raw) && stem.length >= MIN_TERM_CHARS;
    })
    .map(({ stem }) => stem);
  return [...new Set(stems)];
}

/** The content stems of `query` that also occur as a stem in `text`. */
export function leakedStems(query: string, text: string): string[] {
  const inText = new Set(stemsOf(text));
  return contentStems(query).filter((stem) => inText.has(stem));
}

/** The terms the keyword half ORs for `query`: its stems, stop words included, and its identifiers. */
function matchTerms(query: string): string[] {
  const { match } = keywordMatch({
    text: query,
    words: Array.from(queryStemmedTokens(query, stemmer)),
    identifiers: identifiersOf(query).map((raw) => ({ raw, stems: stemsOf(raw) })),
  });
  return Array.from((match ?? "").matchAll(/"((?:[^"]|"")*)"/g), (quoted) => (quoted[1] ?? "").replaceAll('""', '"'));
}

/**
 * Every term of the keyword half's MATCH for `query` that occurs in `text`, as a stem or as written. Only
 * an empty result keeps keyword search from returning `text` for this query at all.
 */
export function ftsOverlap(query: string, text: string): string[] {
  const stems = new Set(stemsOf(text));
  const raw = new Set(Array.from(text.matchAll(RAW_TOKEN), ([token]) => token.toLowerCase()));
  // an identifier is matched as written and with a sentence's period: both are one term
  const found = matchTerms(query)
    .filter((term) => stems.has(term) || raw.has(term))
    .map((term) => term.replace(/\.+$/, ""));
  return [...new Set(found.filter((term) => term !== ""))];
}

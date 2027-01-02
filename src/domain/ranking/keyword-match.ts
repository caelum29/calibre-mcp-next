// The MATCH expression of the keyword half, rendered from the keyword plan. Ported from the Old server's
// src/semantic/store/shared.ts (calibre-mcp #634, #651); the stems come in as data, from the Language packs.
import { type KeywordDrop, type KeywordToken, planKeywordQuery, type TermStats } from "./keyword-plan.js";

/** A word of the query: where it stands, and its stem in each language it may be of. */
export interface StemmedWord {
  index: number;
  length: number;
  stems: readonly string[];
}

/** A query with its words stemmed, and its identifiers (`identifiersOf`) stemmed each on its own. */
export interface StemmedQuery {
  text: string;
  words: readonly StemmedWord[];
  identifiers: readonly { raw: string; stems: readonly string[] }[];
}

/** The MATCH expression, and the terms the plan left out. */
export interface KeywordMatch {
  /** Null when the query has nothing to search for. */
  match: string | null;
  /** Absent when no plan was made, for want of term statistics. */
  dropped?: KeywordDrop[];
}

// A word as the raw column's tokenizer cuts it: these characters besides letters and digits stay in it.
const RAW_TOKEN = /[\p{L}\p{N}\p{M}_+#.-]+/gu;
const ID_CHAR = /[+#.-]/;
const WORD_CHAR = /[\p{L}\p{N}]/u;
const QUOTED = /"([^"]*)"/g;
// FTS5 itself gives a term in more than half of the rows next to no weight, so leaving it out changes
// little in the ranking and saves reading its long posting list.
const MAX_DOC_SHARE = 0.5;
// A stem equal to its surface form would match the raw column too and count twice.
const STEM_COLUMNS = "{body_stem book_meta}";

/** The words of a query that stemming would cut apart (`c++`, `c#`, `node.js`), each once, in lower case. */
export function identifiersOf(query: string): string[] {
  const raw = Array.from(query.matchAll(RAW_TOKEN), ([token]) => token.replace(/\.+$/, "").toLowerCase());
  return [...new Set(raw.filter((token) => ID_CHAR.test(token) && WORD_CHAR.test(token)))];
}

const phrase = (term: string): string => `"${term.replaceAll('"', '""')}"`;
const anyOf = (terms: readonly string[]): string => terms.map(phrase).join(" OR ");

/** An identifier as the raw column holds it: inside a sentence, and at its end with the period. */
const rawForms = (raw: string): string[] => [raw, `${raw}.`];

/** The plan's tokens, one per stem. Only a word's first stem carries the quoted span, whose words must not repeat. */
function tokensOf({ text, words }: StemmedQuery): KeywordToken[] {
  const spans = Array.from(text.matchAll(QUOTED), ({ index, 0: quoted }) => ({
    from: index,
    to: index + quoted.length,
  }));
  return words.flatMap(({ index, length, stems }) => {
    const span = spans.findIndex(({ from, to }) => index > from && index + length < to);
    const raw = text.slice(index, index + length);
    return stems.map((stem, i) => ({ stem, raw, ...(span !== -1 && i === 0 ? { span } : null) }));
  });
}

function unplanned({ words, identifiers }: StemmedQuery): KeywordMatch {
  const terms = [...words.flatMap(({ stems }) => stems), ...identifiers.flatMap(({ raw }) => rawForms(raw))];
  return { match: terms.length > 0 ? anyOf(terms) : null };
}

/**
 * What to match: every stem once, without those in more than half of the Chunks, and the identifiers as
 * written, except one whose stems were all left out. Any term may match; the ranking does the rest.
 * Without `stats` every stem is matched.
 */
export function keywordMatch(query: StemmedQuery, stats?: TermStats): KeywordMatch {
  if (stats === undefined) return unplanned(query);
  const plan = planKeywordQuery(tokensOf(query), stats, { maxDocShare: MAX_DOC_SHARE, bigrams: false });
  const common = new Set(plan.dropped.flatMap(({ term, reason }) => (reason === "too-common" ? [term] : [])));
  const isCommon = ({ stems }: { stems: readonly string[] }): boolean =>
    stems.length > 0 && stems.every((stem) => common.has(stem));
  const kept = query.identifiers.filter((identifier) => !isCommon(identifier));
  const leftOut = query.identifiers.filter(isCommon);
  const parts = [
    ...(plan.terms.length > 0 ? [`${STEM_COLUMNS} : (${anyOf(plan.terms)})`] : []),
    ...kept.flatMap(({ raw }) => rawForms(raw)).map(phrase),
  ];
  return {
    match: parts.length > 0 ? parts.join(" OR ") : null,
    dropped: [...plan.dropped, ...leftOut.map(({ raw }) => ({ term: raw, reason: "too-common" as const }))],
  };
}

/**
 * For each word of the query and then each identifier, once, what matches it alone: where the keyword half looks for it,
 * with no stem left out for being common.
 */
export function wordMatches({ text, words, identifiers }: StemmedQuery): { word: string; match: string }[] {
  const ofWords = words.map(({ index, length, stems }) => ({
    word: text.slice(index, index + length).toLowerCase(),
    match: `${STEM_COLUMNS} : (${anyOf(stems)})`,
  }));
  const ofIdentifiers = identifiers.map(({ raw }) => ({ word: raw, match: anyOf(rawForms(raw)) }));
  const all = [...ofWords, ...ofIdentifiers];
  return all.filter(({ word }, i) => all.findIndex((other) => other.word === word) === i);
}

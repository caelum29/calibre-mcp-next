// Stems for the keyword half, ported from the Old server's src/semantic/stem.ts. The Index's text and
// a query get the same transform, since FTS5 matches words as written and knows no Cyrillic forms.
import type { LanguagePack, LanguageStemmer } from "./language-pack.js";
import { PACKS } from "./packs.js";
import { packForToken, queryPacks } from "./routing.js";

/** How a Book's words are stemmed: its language, and the packs to route over. */
export interface BookStemming {
  language?: string | undefined;
  packs?: readonly LanguagePack[] | undefined;
}

/** How a query's words are stemmed: the languages of the Library's Books, and the packs. */
export interface QueryStemming {
  languages?: ReadonlySet<string | undefined> | undefined;
  packs?: readonly LanguagePack[] | undefined;
}

// Word tokens = runs of letters, digits and underscores, as FTS5's token characters split them.
const TOKEN = /[\p{L}\p{N}_]+/gu;

/** Words that carry digits, underscores or a camelCase hump are identifiers and are not stemmed. */
function isCode(token: string): boolean {
  if (/[\d_]/.test(token)) return true;
  return /\p{Ll}\p{Lu}/u.test(token);
}

/** One word's stem in its Book's language; an identifier or a word of another script only lowercased. */
export function stemToken(token: string, stemmer: LanguageStemmer, book: BookStemming = {}): string {
  const lower = token.toLowerCase();
  if (isCode(token)) return lower;
  const pack = packForToken(token, book.language, book.packs ?? PACKS);
  return pack ? stemmer.stemIn(lower, pack.id) : lower;
}

/** A text as a space-joined stream of stems: what the Index's keyword half stores. */
export function stemText(text: string, stemmer: LanguageStemmer, book: BookStemming = {}): string {
  return [...stemmedTokens(text, stemmer, book)].map((t) => t.stem).join(" ");
}

/** The words of a text with their stems and positions, split as {@link stemText} splits them. */
export function* stemmedTokens(
  text: string,
  stemmer: LanguageStemmer,
  book: BookStemming = {},
): Generator<{ stem: string; index: number; length: number }> {
  for (const m of text.matchAll(TOKEN)) {
    yield { stem: stemToken(m[0], stemmer, book), index: m.index, length: m[0].length };
  }
}

/**
 * A query's words with their stem variants: a word with a pack's distinctive letters gets that
 * pack; an ambiguous one gets the query's evidence pack when the Library's Books were stemmed with
 * it, else one stem per candidate pack, identical stems merged. Without the Library's languages each
 * word has the one stem {@link stemText} gives it.
 */
export function* queryStemmedTokens(
  query: string,
  stemmer: LanguageStemmer,
  library: QueryStemming = {},
): Generator<{ stems: string[]; index: number; length: number }> {
  const matches = [...query.matchAll(TOKEN)];
  const words = matches.flatMap((m) => (isCode(m[0]) ? [] : [m[0]]));
  const packsFor = queryPacks(words, library.languages, library.packs ?? PACKS);
  for (const m of matches) {
    const lower = m[0].toLowerCase();
    const routed = isCode(m[0]) ? [] : packsFor(m[0]);
    const stems = routed.length === 0 ? [lower] : [...new Set(routed.map((p) => stemmer.stemIn(lower, p.id)))];
    yield { stems, index: m.index, length: m[0].length };
  }
}

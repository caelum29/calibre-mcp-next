// Stems a query for the keyword half the way the Index's text was stemmed.
import type { LanguageStemmer } from "../language/language-pack.js";
import { queryStemmedTokens } from "../language/stem-text.js";
import { identifiersOf, type StemmedQuery } from "./keyword-match.js";

/** `text` with the stems of its words and identifiers; `languages` are those the Books of the Index were stemmed in. */
export function stemQuery(
  text: string,
  stemmer: LanguageStemmer,
  languages?: ReadonlySet<string | undefined>,
): StemmedQuery {
  const wordsOf = (part: string) => [...queryStemmedTokens(part, stemmer, { languages })];
  return {
    text,
    words: wordsOf(text),
    // on its own, since an identifier may be stemmed in another language than the whole query
    identifiers: identifiersOf(text).map((raw) => ({ raw, stems: wordsOf(raw).flatMap(({ stems }) => stems) })),
  };
}

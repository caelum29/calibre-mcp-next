// Stems a query for the keyword half the way the Index's text was stemmed.
import type { LanguageStemmer } from "../language/language-pack.js";
import type { StemmedQuery } from "./keyword-match.js";

/** `text` with the stems of its words and identifiers; `languages` are those the Books of the Index were stemmed in. */
export function stemQuery(
  _text: string,
  _stemmer: LanguageStemmer,
  _languages?: ReadonlySet<string | undefined>,
): StemmedQuery {
  throw new Error("not implemented");
}

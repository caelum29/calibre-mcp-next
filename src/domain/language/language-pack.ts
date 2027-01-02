// A Language pack's data, ported from the Old server's src/semantic/language/pack.ts. Its stemmer is
// no part of it: an algorithm sits behind the Stemmer port, which is asked for a language by its id.

/** The languages that have a Language pack. */
export type LanguageId = "en" | "ru" | "uk";

/** Writing systems the keyword half routes by. A word's script picks its candidate packs. */
export type Script = "Latin" | "Cyrillic";

/** What the domain needs of a stemmer: the Stemmer port's method that takes a language. */
export interface LanguageStemmer {
  /** The stem of one lowercased word by the rules of one Language pack. */
  stemIn(lowerWord: string, language: LanguageId): string;
}

/** The data of one Language pack: its stop words and detection hints for the keyword half. */
export interface LanguagePack {
  readonly id: LanguageId;
  /** Bumped whenever the language's stems change; part of the stem version. */
  readonly version: number;
  /** The script this language's words are written in. */
  readonly script: Script;
  /** Letters only this language uses within its script; detection and routing evidence. */
  readonly distinctiveLetters: string;
  /** Function words with no topic, lowercased with ё→е. */
  readonly stopwords: ReadonlySet<string>;
}

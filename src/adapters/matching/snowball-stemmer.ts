// The Stemmer port over snowball-stemmers (English, Russian) and the vendored Ukrainian Snowball
// stemmer. `stem`, which repairs full-text highlights, sends every Cyrillic word through the Russian
// one and does not change before parity with the Old server (ADR-0062); `stemIn` takes the language.
import snowball from "snowball-stemmers";
import type { Stemmer } from "../../app/ports/matching.js";
import type { LanguageId } from "../../domain/language/language-pack.js";
import UkrainianStemmer from "./snowball/ukrainian-stemmer.js";

/** Words with digits or underscores are identifiers: stemming them only breaks exact matches. */
const CODE = /[\d_]/;
const CYRILLIC = /\p{Script=Cyrillic}/u;
const LATIN = /\p{Script=Latin}/u;

/** A {@link Stemmer} over Snowball; `stem` leaves other scripts unchanged. */
export function createSnowballStemmer(): Stemmer {
  const english = snowball.newStemmer("english");
  const russian = snowball.newStemmer("russian");
  // the vendored file is generated JavaScript under @ts-nocheck, so the one method we call is typed here
  const ukrainian: { stemWord(word: string): string } = new UkrainianStemmer();
  const stemmers: Record<LanguageId, (lowerWord: string) => string> = {
    en: (lowerWord) => english.stem(lowerWord),
    // ё and е are one letter to most writers, so both spellings must share a stem
    ru: (lowerWord) => russian.stem(lowerWord.replaceAll("ё", "е")),
    uk: (lowerWord) => ukrainian.stemWord(lowerWord),
  };
  return {
    stem: (lowerWord) => {
      if (CODE.test(lowerWord)) return lowerWord;
      if (CYRILLIC.test(lowerWord)) return stemmers.ru(lowerWord);
      return LATIN.test(lowerWord) ? stemmers.en(lowerWord) : lowerWord;
    },
    stemIn: (lowerWord, language) => stemmers[language](lowerWord),
  };
}

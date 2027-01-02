// The Stemmer port over snowball-stemmers: English Snowball for Latin words, Russian Snowball for
// Cyrillic ones. Ukrainian has no stemmer here yet and goes through the Russian one, as in the Old
// server before its language packs; the highlight repair's prefix fallback covers the rest.
import snowball from "snowball-stemmers";
import type { Stemmer } from "../../app/ports/matching.js";

/** Words with digits or underscores are identifiers: stemming them only breaks exact matches. */
const CODE = /[\d_]/;
const CYRILLIC = /\p{Script=Cyrillic}/u;
const LATIN = /\p{Script=Latin}/u;

/** A {@link Stemmer} for English and Russian; other scripts come back unchanged. */
export function createSnowballStemmer(): Stemmer {
  const english = snowball.newStemmer("english");
  const russian = snowball.newStemmer("russian");
  return {
    stem: (lowerWord) => {
      if (CODE.test(lowerWord)) return lowerWord;
      // ё and е are one letter to most writers, so both spellings must share a stem.
      if (CYRILLIC.test(lowerWord)) return russian.stem(lowerWord.replaceAll("ё", "е"));
      return LATIN.test(lowerWord) ? english.stem(lowerWord) : lowerWord;
    },
    stemIn: (lowerWord, language) => {
      throw new Error(`not implemented: stemIn(${russian.stem(lowerWord)}, ${language})`);
    },
  };
}

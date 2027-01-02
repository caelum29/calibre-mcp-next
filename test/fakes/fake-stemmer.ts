// An in-memory Stemmer: a table of the words its contract uses, so a test needs no Snowball. A word
// outside the table comes back unchanged.
import type { Stemmer } from "../../src/app/ports/matching.js";
import type { LanguageId } from "../../src/domain/language/language-pack.js";

const STEMS: Record<LanguageId, Record<string, string>> = {
  en: { running: "run", runs: "run", threads: "thread" },
  ru: {
    книга: "книг",
    книгу: "книг",
    потоков: "поток",
    функции: "функц",
    ёлки: "елк",
    елки: "елк",
    програмування: "програмуван",
  },
  uk: { функція: "функці", функції: "функці", потоки: "поток", потоків: "поток", програмування: "програм" },
};

const stemIn = (lowerWord: string, language: LanguageId): string => STEMS[language][lowerWord] ?? lowerWord;

/** A {@link Stemmer} over the table. */
export function createFakeStemmer(): Stemmer {
  return {
    stem: (lowerWord) => stemIn(lowerWord, /\p{Script=Cyrillic}/u.test(lowerWord) ? "ru" : "en"),
    stemIn,
  };
}

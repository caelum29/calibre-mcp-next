// What the Stemmer port promises, stated once and run against the in-memory fake and the Snowball
// adapter: inflections of a word share a stem in its language, and the language asked for decides.
import { describe, expect, it } from "vitest";
import type { Stemmer } from "../../src/app/ports/matching.js";

/** Runs the Stemmer contract over the stemmer `make` gives. */
export function describeStemmerContract(name: string, make: () => Stemmer): void {
  describe(`Stemmer contract: ${name}`, () => {
    it.each([
      ["en", "running", "run"],
      ["en", "runs", "run"],
      ["en", "threads", "thread"],
      ["ru", "книга", "книг"],
      ["ru", "книгу", "книг"],
      ["ru", "потоков", "поток"],
      ["uk", "функція", "функці"],
      ["uk", "функції", "функці"],
      ["uk", "потоки", "поток"],
      ["uk", "потоків", "поток"],
    ] as const)("stems the %s word %s to %s", (language, word, stem) => {
      expect(make().stemIn(word, language)).toBe(stem);
    });

    it("gives the two spellings of a Russian word with ё one stem", () => {
      const stemmer = make();
      expect([stemmer.stemIn("ёлки", "ru"), stemmer.stemIn("елки", "ru")]).toEqual(["елк", "елк"]);
    });

    it("stems one word by the rules of the language asked for", () => {
      const stemmer = make();
      expect([stemmer.stemIn("програмування", "ru"), stemmer.stemIn("програмування", "uk")]).toEqual([
        "програмуван",
        "програм",
      ]);
    });

    it("returns a word of digits unchanged in every language", () => {
      const stemmer = make();
      expect([stemmer.stemIn("42", "en"), stemmer.stemIn("42", "ru"), stemmer.stemIn("42", "uk")]).toEqual([
        "42",
        "42",
        "42",
      ]);
    });

    // the full-text highlight repair reads this method, which knows no book language
    it("stems a Latin word as English and a Cyrillic word as Russian when no language is given", () => {
      const stemmer = make();
      expect([stemmer.stem("running"), stemmer.stem("функции"), stemmer.stem("ёлки")]).toEqual(["run", "функц", "елк"]);
    });
  });
}

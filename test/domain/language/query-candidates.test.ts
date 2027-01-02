// Query-side candidate packs, the Old server's test/semantic/query-candidates-654.test.ts. A Book with
// no detected language, or one of another script, stems its words with that script's default pack,
// so the default stays a candidate, and a word's letters switch the whole query only to a candidate.
import { describe, expect, it } from "vitest";
import { createSnowballStemmer } from "../../../src/adapters/matching/snowball-stemmer.js";
import { queryStemmedTokens } from "../../../src/domain/language/stem-text.js";

const stemmer = createSnowballStemmer();
const ru = { stem: (word: string): string => stemmer.stemIn(word, "ru") };
const uk = { stem: (word: string): string => stemmer.stemIn(word, "uk") };
const stems = (query: string, languages: readonly (string | undefined)[]): string[][] =>
  [...queryStemmedTokens(query, stemmer, { languages: new Set(languages) })].map((t) => t.stems);

describe("candidate packs keep the script default (#716 review, fix 1)", () => {
  it("adds Russian when a book of another script could hold Russian-stemmed Cyrillic", () => {
    expect(stems("програмування", ["en", "uk"])).toEqual([[ru.stem("програмування"), uk.stem("програмування")]]);
  });

  it("adds Russian when a book has no detected language", () => {
    expect(stems("програмування", [undefined, "uk"])).toEqual([[ru.stem("програмування"), uk.stem("програмування")]]);
  });

  it("keeps Ukrainian alone when every book is Ukrainian", () => {
    expect(stems("програмування", ["uk"])).toEqual([[uk.stem("програмування")]]);
  });
});

describe("distinctive letters switch the query only to a candidate pack (#716 review, fix 2)", () => {
  it("keeps Russian stems for ambiguous tokens in a library without Ukrainian books", () => {
    expect(stems("взаємного блокування потоків", ["en", "ru"])).toEqual([
      [uk.stem("взаємного")],
      [ru.stem("блокування")],
      [uk.stem("потоків")],
    ]);
  });

  it("stems the whole query as Ukrainian when the library has Ukrainian books", () => {
    expect(stems("взаємного блокування потоків", ["en", "ru", "uk"])).toEqual([
      [uk.stem("взаємного")],
      [uk.stem("блокування")],
      [uk.stem("потоків")],
    ]);
  });
});

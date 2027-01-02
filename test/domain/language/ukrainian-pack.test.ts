// The Ukrainian Language pack, the Old server's test/semantic/ukrainian-pack-654.test.ts: its stemmer
// joins the inflections the Russian one leaves apart, a Russian quote in a Ukrainian Book stems as
// Russian, and an ambiguous query takes both packs only where Ukrainian Books exist.
import { describe, expect, it } from "vitest";
import { createSnowballStemmer } from "../../../src/adapters/matching/snowball-stemmer.js";
import { detectBookLanguage } from "../../../src/domain/language/detect.js";
import { PACKS } from "../../../src/domain/language/packs.js";
import { stemVersion } from "../../../src/domain/language/routing.js";
import {
  queryStemmedTokens,
  stemText as stemTextWith,
  stemToken as stemTokenWith,
} from "../../../src/domain/language/stem-text.js";

const stemmer = createSnowballStemmer();
const stemText = (text: string, language: string): string => stemTextWith(text, stemmer, { language });
const stemToken = (token: string, language: string): string => stemTokenWith(token, stemmer, { language });
const stems = (query: string, languages: readonly string[]): string[][] =>
  [...queryStemmedTokens(query, stemmer, { languages: new Set(languages) })].map((t) => t.stems);

describe("Ukrainian pack", () => {
  it("is compiled in after en and ru, so Cyrillic still defaults to Russian", () => {
    expect([PACKS.map((p) => p.id), stemVersion()]).toEqual([["en", "ru", "uk"], "en:1|ru:1|uk:1"]);
  });

  it.each([
    ["функція", "функції", "функці"],
    ["результат", "результатів", "результат"],
    ["потоки", "потоків", "поток"],
  ])("stems %s and %s to one stem in a Ukrainian book (%s)", (a, b, stem) => {
    expect([stemToken(a, "uk"), stemToken(b, "uk")]).toEqual([stem, stem]);
  });

  it("stems a Russian quote inside a Ukrainian book with the Russian stemmer", () => {
    expect(stemText("Він писав: вопросы", "uk")).toBe("він пис вопрос");
  });

  it("stems a Ukrainian word with Ukrainian letters as Ukrainian inside a Russian book", () => {
    // результатов (Russian) has no і/ї/є/ґ, so it stays on the Russian stemmer
    expect([stemToken("функції", "ru"), stemToken("результатов", "ru")]).toEqual(["функці", "результат"]);
  });

  it("detects a Ukrainian text as uk with the compiled-in packs", () => {
    const text =
      "Ця книга розповідає про функції та потоки. Кожна функція повертає результат, і цей результат " +
      "можна зберегти. Якщо потоків багато, їх треба узгоджувати.";
    expect(detectBookLanguage(text)).toBe("uk");
  });
});

describe("ambiguous query `мова програмування`", () => {
  it("takes the Russian and Ukrainian stems in a Library with Ukrainian Books, identical stems merged", () => {
    expect(stems("мова програмування", ["en", "ru", "uk"])).toEqual([["мов"], ["програмуван", "програм"]]);
  });

  it("keeps the Russian stems alone in a Library without Ukrainian Books", () => {
    expect(stems("мова програмування", ["en", "ru"])).toEqual([["мов"], ["програмуван"]]);
  });

  it("stems the whole query as Ukrainian when one word has Ukrainian letters", () => {
    expect(stems("кешування результатів функції", ["ru", "uk"])).toEqual([["кешув"], ["результат"], ["функці"]]);
  });
});

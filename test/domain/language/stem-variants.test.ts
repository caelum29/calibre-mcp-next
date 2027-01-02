// Stems over the language routing, the Old server's test/semantic/stem-variants-654.test.ts: the
// Index side in a Book's language, the query side one stem per candidate pack. Routed over the real
// en/ru stemmers plus stub uk packs.
import { describe, expect, it } from "vitest";
import { createSnowballStemmer } from "../../../src/adapters/matching/snowball-stemmer.js";
import type { LanguagePack, LanguageStemmer } from "../../../src/domain/language/language-pack.js";
import { en as enData, ru as ruData } from "../../../src/domain/language/packs.js";
import { queryStemmedTokens as queryWith, stemText as stemTextWith } from "../../../src/domain/language/stem-text.js";

/** A pack with the stems it gives, as the Old server's packs carried them. */
type StubPack = LanguagePack & { stem: (word: string) => string };

const snowball = createSnowballStemmer();
const en: StubPack = { ...enData, stem: (w) => snowball.stemIn(w, "en") };
const ru: StubPack = { ...ruData, stem: (w) => snowball.stemIn(w, "ru") };
const uk: StubPack = {
  id: "uk",
  version: 1,
  script: "Cyrillic",
  distinctiveLetters: "іїєґ",
  stopwords: new Set(["та"]),
  stem: (w) => `uk:${w}`,
};
const WITH_UK: readonly StubPack[] = [en, ru, uk];

const stemmerOf = (packs: readonly StubPack[]): LanguageStemmer => ({
  stemIn: (word, language) => packs.find((p) => p.id === language)?.stem(word) ?? word,
});
const stemText = (text: string, language: string, packs: readonly StubPack[]): string =>
  stemTextWith(text, stemmerOf(packs), { language, packs });
const queryStemmedTokens = (query: string, languages: ReadonlySet<string> | undefined, packs: readonly StubPack[]) =>
  queryWith(query, stemmerOf(packs), { languages, packs });

const variants = (query: string, langs?: readonly string[], packs = WITH_UK) =>
  [...queryStemmedTokens(query, langs ? new Set(langs) : undefined, packs)].map((t) => t.stems);

describe("index side: stemText in the book's language", () => {
  it("stems a Ukrainian book's words as Ukrainian, a Russian quote as Russian, Latin as English", () => {
    expect(stemText("Мова вопросы functions", "uk", WITH_UK)).toBe(
      `uk:мова ${ru.stem("вопросы")} ${en.stem("functions")}`,
    );
  });

  it("leaves identifiers raw whatever the book language", () => {
    expect(stemText("utf8 __init__ camelCase", "uk", WITH_UK)).toBe("utf8 __init__ camelcase");
  });
});

describe("query side: stem variants per token", () => {
  it("gives an ambiguous Cyrillic token one stem per candidate pack, in pack order", () => {
    expect(variants("мова програмування", ["ru", "uk"])).toEqual([
      [ru.stem("мова"), "uk:мова"],
      [ru.stem("програмування"), "uk:програмування"],
    ]);
  });

  it("merges identical stems into one", () => {
    const ukSameAsRu: StubPack = { ...uk, stem: (w) => ru.stem(w) };
    expect(variants("мова", ["ru", "uk"], [en, ru, ukSameAsRu])).toEqual([[ru.stem("мова")]]);
  });

  it("keeps one stem per token when the query decides its language", () => {
    expect(variants("кешування функції", ["ru", "uk"])).toEqual([["uk:кешування"], ["uk:функції"]]);
  });

  it("keeps identifiers raw, with a single variant", () => {
    expect(variants("utf8 мова", ["ru", "uk"])).toEqual([["utf8"], [ru.stem("мова"), "uk:мова"]]);
  });

  it("reports each token's position in the query", () => {
    expect([...queryStemmedTokens("ab, мова", new Set(["ru"]), WITH_UK)].map((t) => [t.index, t.length])).toEqual([
      [0, 2],
      [4, 4],
    ]);
  });
});

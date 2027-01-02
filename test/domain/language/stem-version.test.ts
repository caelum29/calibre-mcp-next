// Pins each Language pack's version to the stems its rules store (ADR-0066): stems that change without
// a new version would leave an Index holding old ones with nothing to say so.
import { describe, expect, it } from "vitest";
import { createSnowballStemmer } from "../../../src/adapters/matching/snowball-stemmer.js";
import { PACKS } from "../../../src/domain/language/packs.js";
import { stemText } from "../../../src/domain/language/stem-text.js";

// inflections, a quote in another language, identifiers and punctuation: each rule moves a stem
const TEXTS = {
  en: "Running threads cached generalization happily; utf8 __init__ camelCase c++ node.js, функції и вопросы",
  ru: "Книгами программирование потоков Ёлки согласовывать: utf8 functions, функції",
  uk: "Функціями програмування потоків результатів взаємного кешування: вопросы, ещё functions utf8",
} as const;

describe("stem version", () => {
  it("names the stems each Language pack's version gives", () => {
    const stemmer = createSnowballStemmer();
    const results = PACKS.map(
      (pack) => `${pack.id}:${pack.version} ${stemText(TEXTS[pack.id], stemmer, { language: pack.id })}`,
    );

    expect(results).toEqual([
      "en:1 run thread cach general happili utf8 __init__ camelcase c node js функці и вопрос",
      "ru:1 книг программирован поток елк согласовыва utf8 function функці",
      "uk:1 функці програм поток результат взаємн кешув вопрос ещ function utf8",
    ]);
  });
});

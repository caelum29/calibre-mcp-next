// Pins each Language pack's version to the stems its words get (ADR-0066): stems that change without
// a new version would leave an Index holding old ones with nothing to say so.
import { describe, expect, it } from "vitest";
import { createSnowballStemmer } from "../../../src/adapters/matching/snowball-stemmer.js";
import { PACKS } from "../../../src/domain/language/packs.js";

const WORDS = {
  en: "running threads functions cached generalization happily",
  ru: "книгами программирование потоков ёлки функции согласовывать",
  uk: "функціями програмування потоків результатів взаємного кешування",
} as const;

describe("stem version", () => {
  it("names the stems each Language pack's version gives", () => {
    const stemmer = createSnowballStemmer();
    const results = PACKS.map((pack) => {
      const stems = WORDS[pack.id].split(" ").map((word) => stemmer.stemIn(word, pack.id));
      return `${pack.id}:${pack.version} ${stems.join(" ")}`;
    });

    expect(results).toEqual([
      "en:1 run thread function cach general happili",
      "ru:1 книг программирован поток елк функц согласовыва",
      "uk:1 функці програм поток результат взаємн кешув",
    ]);
  });
});

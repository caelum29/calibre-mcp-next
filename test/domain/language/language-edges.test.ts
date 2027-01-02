// The Language pack rules the Old server's tests leave open: which part of a long Book is read, how
// many distinctive letters decide, and what routing does with few packs or no languages.
import { describe, expect, it } from "vitest";
import { createSnowballStemmer } from "../../../src/adapters/matching/snowball-stemmer.js";
import { detectBookLanguage } from "../../../src/domain/language/detect.js";
import { en } from "../../../src/domain/language/packs.js";
import { queryPacks } from "../../../src/domain/language/routing.js";
import { queryStemmedTokens, stemText, stemToken } from "../../../src/domain/language/stem-text.js";

const stemmer = createSnowballStemmer();

describe("the part of a Book that detection reads", () => {
  it("reads three windows inside a long Book, not its ends or the text between them", () => {
    const window = "мова ".repeat(8000);
    const between = "word ".repeat(12_000);
    // 40,000 characters around each quarter of 400,000 are Cyrillic, the rest Latin and more of it
    const text = [
      between,
      "word ".repeat(4000),
      window,
      between,
      window,
      between,
      window,
      between,
      "word ".repeat(4000),
    ]
      .join("")
      .slice(0, 400_000);

    expect(detectBookLanguage(text)).toBe("ru");
  });

  it("reads a Book of 120,000 characters whole", () => {
    expect(detectBookLanguage("мова ".padEnd(120_000, "1"))).toBe("ru");
  });
});

describe("how many distinctive letters decide", () => {
  it("decides by letters at three times the runner-up's count, over the stop words", () => {
    expect(detectBookLanguage("и не что как і і і ы")).toBe("uk");
  });

  it("leaves it to the stop words below three times the runner-up's count", () => {
    expect(detectBookLanguage("и не что это как так он і і і і ы ы")).toBe("ru");
  });

  it("keeps the script's default pack when the stop words tie", () => {
    expect(detectBookLanguage("мова полиця")).toBe("ru");
  });

  it("counts a stop word written with ё", () => {
    expect(detectBookLanguage("ещё ещё та")).toBe("ru");
  });

  it("has no language for a script that no pack writes", () => {
    expect(detectBookLanguage("мова", [en])).toBeUndefined();
  });
});

describe("routing with no languages or no pack", () => {
  it("takes the script's default pack for a Library with no Books in the Index", () => {
    expect(queryPacks(["мова"], new Set())("мова").map((p) => p.id)).toEqual(["ru"]);
  });

  it("leaves a word unchanged when the packs given have none for its script", () => {
    expect(stemText("книги", stemmer, { packs: [en] })).toBe("книги");
    expect([...queryStemmedTokens("книги", stemmer, { packs: [en] })].map((t) => t.stems)).toEqual([["книги"]]);
  });

  it("leaves an identifier with digits or underscores unstemmed on both sides", () => {
    expect(stemToken("utf8_parsing", stemmer)).toBe("utf8_parsing");
    expect([...queryStemmedTokens("utf8_parsing", stemmer)].map((t) => t.stems)).toEqual([["utf8_parsing"]]);
  });
});

// Stems of single words and whole texts, the Old server's test/semantic/stem.test.ts over the
// Snowball adapter.
import { describe, expect, it } from "vitest";
import { createSnowballStemmer } from "../../../src/adapters/matching/snowball-stemmer.js";
import {
  stemmedTokens,
  stemText as stemTextWith,
  stemToken as stemTokenWith,
} from "../../../src/domain/language/stem-text.js";

const stemmer = createSnowballStemmer();
const stemText = (text: string): string => stemTextWith(text, stemmer);
const stemToken = (token: string): string => stemTokenWith(token, stemmer);

describe("stemText / stemToken", () => {
  it("collapses Russian inflections to a shared stem", () => {
    // The whole point of pre-stemming: unicode61 alone never matches these.
    expect(stemText("книга книги книгу книгами")).toBe("книг книг книг книг");
  });

  it("normalizes ё→е so both spellings share a stem", () => {
    expect(stemToken("ёлки")).toBe(stemToken("елки"));
  });

  it("stems English inflections", () => {
    expect(stemText("running runs runner")).toBe("run run runner");
  });

  it("leaves identifiers with digits or underscores raw (lowercased)", () => {
    expect(stemToken("__init__")).toBe("__init__");
    expect(stemToken("utf8")).toBe("utf8");
    expect(stemToken("v2")).toBe("v2");
  });

  it("leaves camelCase identifiers raw", () => {
    expect(stemToken("ConsumerRebalanceListener")).toBe("consumerrebalancelistener");
  });

  it("drops punctuation and lowercases, keeping token order", () => {
    expect(stemText("Hello, World!")).toBe("hello world");
  });

  it("returns an empty string for text with no word tokens", () => {
    expect(stemText("... !!! ---")).toBe("");
  });
});

describe("stemmedTokens", () => {
  it("gives each word's stem with its position in the text", () => {
    expect([...stemmedTokens("Books, книги", stemmer)]).toEqual([
      { stem: "book", index: 0, length: 5 },
      { stem: "книг", index: 7, length: 5 },
    ]);
  });
});

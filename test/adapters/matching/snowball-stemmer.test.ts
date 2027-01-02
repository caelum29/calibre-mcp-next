// The Snowball adapter keeps the Stemmer port's contract.
// Beyond it, `stem` leaves identifiers whole.
import { describe, expect, it } from "vitest";
import { createSnowballStemmer } from "../../../src/adapters/matching/snowball-stemmer.js";
import { describeStemmerContract } from "../../contracts/stemmer.contract.js";

describeStemmerContract("Snowball", createSnowballStemmer);

describe("createSnowballStemmer", () => {
  it("leaves a word with digits or underscores whole when no language is given", () => {
    expect(createSnowballStemmer().stem("utf8_parsing")).toBe("utf8_parsing");
  });
});

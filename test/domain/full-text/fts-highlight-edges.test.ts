// Edge cases of the #308 highlight repair beyond the Old server's tests: queries with no terms,
// empty phrases, punctuation-only tokens and highlights, and a NOT before a bare NEAR.
import { describe, expect, it } from "vitest";
import { createSnowballStemmer } from "../../../src/adapters/matching/snowball-stemmer.js";
import { repairSnippets } from "../../../src/domain/full-text/fts-highlight.js";

const how = { start: ">>", end: "<<", ...createSnowballStemmer() };
const repair = (query: string, snippet: string): string => repairSnippets(query, [snippet], how)[0] ?? "";

describe("FTS highlight repair, edge cases", () => {
  it.each(["", "AND", "( )", '""'])("leaves every snippet unchanged for a query with no terms: %j", (query) => {
    expect(repair(query, ">>bogus<< event")).toBe(">>bogus<< event");
  });

  it("ignores an empty phrase and repairs with the other terms", () => {
    expect(repair('"" event', ">>bogus<< event")).toBe("bogus >>event<<");
  });

  it("ignores a token without letters or digits", () => {
    expect(repair("- event", ">>bogus<< event")).toBe("bogus >>event<<");
  });

  it("keeps a highlight on punctuation alone, as it holds no word to judge", () => {
    expect(repair("event", ">>--<< event")).toBe(">>--<< event");
  });

  it("skips a bare NEAR after NOT as the negated operand", () => {
    expect(repair("docker NOT NEAR", ">>bogus<< docker near")).toBe("bogus >>docker<< near");
  });
});

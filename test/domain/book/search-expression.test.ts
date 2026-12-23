// #172: a template search can run code inside Calibre before 9.2.1, so the server refuses any
// expression that holds one. The table reads expressions the way Calibre's search parser does.
import { describe, expect, it } from "vitest";
import {
  isTemplateSearch,
  isWholeExpression,
  locationTerms,
  valueTerms,
} from "../../../src/domain/book/search-expression.js";

describe("isTemplateSearch", () => {
  it.each([
    ['template:"program: 1#@#:n:=1"', "a template location with a quoted value"],
    ["tags:fiction and (not TEMPLATE:x)", "after not, inside parentheses, upper case"],
    ["(template:x)", "right after an opening parenthesis"],
    ["template:", "the location alone"],
    ['tags:"a" or template:"x"', "after a quoted word"],
    ["(tags:a)template:x", "right after a closing parenthesis"],
    [String.raw`title:"a \" b" template:x`, "after a quoted word holding an escaped quote"],
    ["\ttemplate:x", "after a tab"],
    [String.raw`title:"a\\" template:x`, "after a quoted word that ends in an escaped backslash"],
    ['"abc template:x', "after an unclosed quote, which starts no quoted word"],
    // Added after the code review: Calibre's parser is Python, whose \s also matches these.
    ["a\u001Ctemplate:x", "after U+001C, a separator to Python"],
    ["a\u001Ftemplate:x", "after U+001F, a separator to Python"],
    ["a\u0085template:x", "after U+0085 (next line), a separator to Python"],
  ])("finds a template search in %s (%s)", (query) => {
    expect(isTemplateSearch(query)).toBe(true);
  });

  it.each([
    ['title:"template: a novel"', "inside a quoted value"],
    ['"template:x"', "a quoted word, searched in every field"],
    ["template", "no colon"],
    ["tags:template", "a value, not a location"],
    ["=template:x", "a word whose location part is not template"],
    ["templates:x", "another location name"],
    ["", "the empty expression"],
    [String.raw`title:"a \" template:x"`, "inside a quoted value with an escaped quote"],
    [String.raw`title:a\(template:x`, "after an escaped parenthesis, still one word"],
    // Added after pnpm mutate: an escape stays part of its word, and a word needs its colon.
    [String.raw`\(template:x`, "a word that starts with an escaped parenthesis"],
    ["templateX", "a word one longer than template, with no colon"],
  ])("finds none in %s (%s)", (query) => {
    expect(isTemplateSearch(query)).toBe(false);
  });
});

// #240: a query joined to another term in one expression must not reach outside its own parentheses.
describe("isWholeExpression", () => {
  it.each([
    'tags:"=Christmas"',
    "(tags:a or tags:b) and not id:7",
    String.raw`title:"a \" (b"`,
    String.raw`title:a\(b`,
  ])("is true for %s", (query) => {
    expect(isWholeExpression(query)).toBe(true);
  });

  it.each(["id:7) or (id:8", "(id:7", "id:7)", 'tags:"detective', ")("])("is false for %s", (query) => {
    expect(isWholeExpression(query)).toBe(false);
  });
});

describe("locationTerms", () => {
  it("keeps the terms before an unclosed quote and reads none after it", () => {
    expect(locationTerms('year:2020 "open tags:x')).toEqual([{ word: "year", term: "year:2020" }]);
  });
});

describe("valueTerms", () => {
  it("reads a quoted word, or a word that starts with its colon, as no term", () => {
    expect(valueTerms('"tags:x"')).toEqual([]);
    expect(valueTerms(":x")).toEqual([]);
    expect(valueTerms("a:x")).toEqual([{ word: "a", value: "x", term: "a:x" }]);
  });

  it("reads the quoted word after the colon as the value, with its quotes and escapes off", () => {
    expect(valueTerms(String.raw`search:="Say \"hi\"" b:y`)).toEqual([
      { word: "search", value: 'Say "hi"', term: String.raw`search:="Say \"hi\""` },
      { word: "b", value: "y", term: "b:y" },
    ]);
  });
});

// #560 / ADR-0033 item 5: the EPUB artefact rule set of the normalisation stage, for ebook-convert
// (Markdown) text only. The samples are invented, with the artefacts books 929, 146, 624 and 715 showed.
import { describe, expect, it } from "vitest";
import { normaliseText, ruleSetsFor } from "../../../src/domain/book-text/normalise.js";
import { toRaw } from "../../../src/domain/book-text/offset-map.js";

const epub = (raw: string) => normaliseText(raw, ruleSetsFor("ebook-convert")).text;

describe("EPUB artefact rules (#560)", () => {
  it("unescapes Markdown punctuation and strips paired emphasis (book 929)", () => {
    expect(epub(String.raw`Neap tides \(the weakest ones\) return`)).toBe("Neap tides (the weakest ones) return");
    expect(epub(String.raw`moor at *LWS* \(low water springs\) and wait`)).toBe(
      "moor at LWS (low water springs) and wait",
    );
  });

  it("collapses blank runs and unescapes brackets inside emphasis (book 146)", () => {
    const raw =
      "so the ferry stays in port.\n\n\n\n\n\n*\u201cNever argue with a falling glass\u201d \\[a saying painted over the harbour door\\].*\n\n\n\n\n\n";
    expect(epub(raw)).toBe(
      "so the ferry stays in port.\n\n\u201cNever argue with a falling glass\u201d [a saying painted over the harbour door].\n\n",
    );
    expect(epub("Knots for Small Boats\n\n\n\n\n\n*By* Iris Moor\n\n\n\n\n\n \n\n \n\n \n\n\u00a9 Iris")).toBe(
      "Knots for Small Boats\n\nBy Iris Moor\n\n\u00a9 Iris",
    );
  });

  it("makes bold code readable again (book 624)", () => {
    const raw =
      '**impl Bell \\{ fn ring\\( &self \\) \\{**\n\n**println\\! \\( "\\{\\}" , self\\.strikes \\[ 0 \\] \\) ;**\n\n**\\} \\}**\n\n';
    expect(epub(raw)).toBe('impl Bell { fn ring( &self ) {\n\nprintln! ( "{}" , self.strikes [ 0 ] ) ;\n\n} }\n\n');
  });

  it("squeezes token-spaced code (book 715)", () => {
    const raw =
      "        crew    .    sort    (    key    =    by_name    )    \n" +
      "        total    =    sum    ((    fees    [    day    ]    ,    start    =    0    ))    \n";
    expect(epub(raw)).toBe("        crew.sort(key = by_name )\n        total = sum((fees[day ] , start = 0 ))\n");
  });

  it("strips inline-code backticks at word boundaries", () => {
    expect(epub("call `fetch()` first, then `a`b")).toBe("call fetch() first, then `a`b");
  });

  it("strips trailing spaces on a line", () => {
    expect(epub("hard break  \nnext line\t\nend")).toBe("hard break\nnext line\nend");
  });

  it("changes nothing inside fenced code", () => {
    const raw = "before \\(x\\)\n\n```\nfoo \\( bar *x*   .   y   (   z   \n\n\n\n`q`\n```\nafter *y*";
    expect(epub(raw)).toBe("before (x)\n\n```\nfoo \\( bar *x*   .   y   (   z   \n\n\n\n`q`\n```\nafter y");
  });

  it("leaves an unpaired or arithmetic asterisk and snake_case alone", () => {
    const raw = "a*b, 2 * 3 * 4, a*b*c and snake_case_name";
    expect(epub(raw)).toBe(raw);
  });

  it("keeps heading markers and never turns an escaped # into a heading", () => {
    const raw = "text\n## Chapter \\(1\\)\n\n### Sub\n\\# not a heading\n# Top";
    expect(epub(raw)).toBe("text\n## Chapter (1)\n\n### Sub\n\\# not a heading\n# Top");
  });

  it("leaves a space-aligned table alone", () => {
    const raw = "Name        Age    City\nAlice       30     Paris\nVersion     1.0    2020\n";
    expect(epub(raw)).toBe(raw);
  });

  it("keeps every page break and maps offsets back to the raw text", () => {
    const raw = "page one \\(x\\)   \n\f\n\n\n\n**let mut x = vec\\! \\[1\\];**\f";
    const { text, map } = normaliseText(raw, ruleSetsFor("ebook-convert"));
    expect(text).toBe("page one (x)\n\f\n\nlet mut x = vec! [1];\f");
    expect(text.split("\f").length).toBe(raw.split("\f").length);
    expect(toRaw(map, text.indexOf("let"))).toBe(raw.indexOf("let"));
    expect(toRaw(map, text.indexOf("vec"))).toBe(raw.indexOf("vec"));
    expect(toRaw(map, text.length)).toBe(raw.length);
  });

  it("runs only on ebook-convert Markdown output", () => {
    const raw = "a \\(b\\) *c*\n\n\n\nd";
    expect(normaliseText(raw, ruleSetsFor("pdftotext")).text).toBe(raw);
    expect(normaliseText(raw, ruleSetsFor("ebook-convert:plain")).text).toBe(raw);
    expect(normaliseText(raw, ruleSetsFor("raw")).text).toBe(raw);
  });
});

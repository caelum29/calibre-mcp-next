// Passages inside one Book text (#23, calibre-mcp #637): literal and keyword matching, which give
// the regex engine no query, each match at the character offset calibre_read_book takes, with a short excerpt.
// findPassages caps them at MAX_MATCHES by the RegexScanner's rule (#387).
import * as fc from "fast-check";
import { describe, expect, it } from "vitest";
import { KEYWORD_SPAN, MAX_MATCHES, findPassages, passageAt } from "../../../src/domain/passages/passages.js";

const TEXT = "…the event store keeps every event. Event sourcing is a way to persist state as events.";

const findLiteral = (text: string, phrase: string) => findPassages(text, phrase, "literal").matches;
// Lower case with each whitespace run as one space: two occurrences of a phrase may space it differently.
const oneSpaced = (text: string) => text.replaceAll(/\s+/g, " ").toLowerCase();
const findKeywords = (text: string, words: string[]) => findPassages(text, words.join(" "), "keyword").matches;

describe("findPassages literal", () => {
  it("finds a phrase case-insensitively at its character offset", () => {
    expect(findLiteral(TEXT, "event sourcing")).toEqual([{ index: TEXT.indexOf("Event sourcing"), length: 14 }]);
  });

  it("finds every occurrence, in text order, without overlaps", () => {
    expect(findLiteral("aaaa", "aa")).toEqual([
      { index: 0, length: 2 },
      { index: 2, length: 2 },
    ]);
    expect(findLiteral(TEXT, "EVENT").map((m) => m.index)).toEqual([5, 29, 36, 80]);
  });

  it("keeps offsets right after characters whose lower case is longer (İ)", () => {
    const text = "İstanbul and Event sourcing";
    expect(findLiteral(text, "event")).toEqual([{ index: text.indexOf("Event"), length: 5 }]);
  });

  it.each([
    ["a line break", "theatrical, the\nhero and heroine", 32],
    ["a page break", "theatrical, the\fhero and heroine", 32],
    ["two spaces", "theatrical, the  hero and heroine", 33],
    ["a non-breaking space", "theatrical, the\u00A0hero and heroine", 32],
    ["a tab and a line break", "theatrical,\tthe\r\nhero and heroine", 33],
  ])("finds a phrase whose words %s separates, over the text it matched", (_, wrapped, length) => {
    expect(findLiteral(`It is ${wrapped}.`, "theatrical, the hero and heroine")).toEqual([{ index: 6, length }]);
  });

  it("finds a phrase the query writes over two lines where the text has one", () => {
    expect(findLiteral(TEXT, "event\n  sourcing")).toEqual([{ index: TEXT.indexOf("Event sourcing"), length: 14 }]);
  });

  it("keeps each offset right after the whitespace runs before it", () => {
    expect(findLiteral("x   y x\n\ny x y", "x y")).toEqual([
      { index: 0, length: 5 },
      { index: 6, length: 4 },
      { index: 11, length: 3 },
    ]);
  });

  it("needs whitespace where the query has it, and nowhere else", () => {
    expect([findLiteral("he ro", "hero"), findLiteral("hero", "he ro")]).toEqual([[], []]);
  });

  it("finds nothing for a phrase the text does not hold, or an empty one", () => {
    expect(findLiteral(TEXT, "kafka")).toEqual([]);
    expect(findLiteral(TEXT, "")).toEqual([]);
  });

  it("for any text and any piece of it, every reported offset points at that piece", async () => {
    await fc.assert(
      fc.property(
        fc.string({ minLength: 1, maxLength: 300 }).chain((text) =>
          fc.record({
            text: fc.constant(text),
            span: fc
              .nat({ max: text.length - 1 })
              .chain((start) => fc.tuple(fc.constant(start), fc.integer({ min: start + 1, max: text.length }))),
          }),
        ),
        ({ text, span: [start, end] }) => {
          // A phrase is matched without the blanks around it.
          const piece = text.slice(start, end).trim();
          fc.pre(piece !== "");
          const matches = findLiteral(text, piece);
          expect(matches.length).toBeGreaterThan(0);
          for (const m of matches) {
            expect(oneSpaced(text.slice(m.index, m.index + m.length))).toBe(oneSpaced(piece));
          }
        },
      ),
    );
  });
});

describe("findPassages keyword", () => {
  it("finds each spot where every word occurs close together, from its first word, without overlaps", () => {
    const text = `${"filler ".repeat(100)}Sourcing every event is what we call event sourcing.`;
    const first = text.indexOf("Sourcing");
    const second = text.lastIndexOf("event sourcing");
    expect(findKeywords(text, ["event", "sourcing"])).toEqual([
      { index: first, length: text.indexOf("event is") + 5 - first },
      { index: second, length: 14 },
    ]);
  });

  it("finds nothing when the words are far apart or one is missing", () => {
    expect(findKeywords(`event ${"x ".repeat(400)} sourcing`, ["event", "sourcing"])).toEqual([]);
    expect(findKeywords(TEXT, ["event", "kafka"])).toEqual([]);
  });
});

/** How many matches findPassages keeps, and whether it says there are more. */
function capped(text: string, query: string, mode: "literal" | "keyword"): [number, boolean] {
  const found = findPassages(text, query, mode);
  return [found.matches.length, found.more];
}

describe("findPassages keyword span", () => {
  it("finds words that end exactly KEYWORD_SPAN characters after the first starts, and not one more", () => {
    const within = `event${" ".repeat(KEYWORD_SPAN - 13)}sourcing`;
    expect([within.length, findKeywords(within, ["event", "sourcing"])]).toEqual([
      KEYWORD_SPAN,
      [{ index: 0, length: KEYWORD_SPAN }],
    ]);
    expect(findKeywords(`event ${within.slice(5)}`, ["event", "sourcing"])).toEqual([]);
  });
});

describe("findPassages cap (#387)", () => {
  it.each<["literal" | "keyword", string, string]>([
    ["literal", "x", "x "],
    ["keyword", "x", "x "],
    ["keyword", "a b", "a b "],
  ])("%s %j: all matches below and at MAX_MATCHES, the first MAX_MATCHES and more above it", (mode, query, unit) => {
    const at = (n: number) => capped(unit.repeat(n), query, mode);
    expect([at(MAX_MATCHES - 1), at(MAX_MATCHES), at(MAX_MATCHES + 1), at(MAX_MATCHES * 5)]).toEqual([
      [MAX_MATCHES - 1, false],
      [MAX_MATCHES, false],
      [MAX_MATCHES, true],
      [MAX_MATCHES, true],
    ]);
  });

  it("keeps the first MAX_MATCHES matches in text order", () => {
    const text = "a b ".repeat(MAX_MATCHES + 1);
    const { matches } = findPassages(text, "b a", "keyword");
    expect([matches[0], matches.at(-1)]).toEqual([
      { index: 0, length: 3 },
      { index: (MAX_MATCHES - 1) * 4, length: 3 },
    ]);
  });

  it("finds nothing, and no more, for a query with no words", () => {
    expect(findPassages(TEXT, "  ", "literal")).toEqual({ matches: [], more: false });
    expect(findPassages(TEXT, "  ", "keyword")).toEqual({ matches: [], more: false });
  });

  it("matches a literal phrase without the blanks around it", () => {
    expect(findLiteral(TEXT, "  event sourcing \n")).toEqual([{ index: TEXT.indexOf("Event sourcing"), length: 14 }]);
  });
});

describe("passageAt", () => {
  it("gives the match's offset and an excerpt around it, on one line", () => {
    const passage = passageAt(TEXT, { index: 36, length: 14 });
    expect(passage.offset).toBe(36);
    expect(passage.excerpt).toBe(TEXT);
  });

  it("marks a cut excerpt with … at each cut end", () => {
    const text = `${"a ".repeat(200)}Event sourcing${" b".repeat(200)}`;
    const passage = passageAt(text, { index: 400, length: 14 });
    expect(passage.excerpt.startsWith("…")).toBe(true);
    expect(passage.excerpt.endsWith("…")).toBe(true);
    expect(passage.excerpt).toContain("Event sourcing");
    expect(passage.excerpt.length).toBeLessThan(300);
    expect(passageAt("Event\nsourcing", { index: 0, length: 5 }).excerpt).toBe("Event sourcing");
  });

  it("cuts a long match to the 60 characters before it and 340 from its start (#864)", () => {
    const text = `${"a".repeat(100)}${"b".repeat(20_000)}`;
    expect(passageAt(text, { index: 100, length: 20_000 })).toEqual({
      offset: 100,
      excerpt: `…${"a".repeat(60)}${"b".repeat(340)}…`,
    });
  });

  it("keeps the 140 characters after a match of 200 characters (#864)", () => {
    const text = `${"b".repeat(200)}${"c".repeat(500)}`;
    expect(passageAt(text, { index: 0, length: 200 }).excerpt).toBe(`${"b".repeat(200)}${"c".repeat(140)}…`);
  });
});

describe("KEYWORD_SPAN (#385)", () => {
  it("is the 200 characters the tool's mode description states", () => {
    expect(KEYWORD_SPAN).toBe(200);
  });
});

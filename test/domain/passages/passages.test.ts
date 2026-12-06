// Passages inside one Book text (#23, calibre-mcp #637): literal and keyword matching without the
// regex engine, each match at the character offset calibre_read_book takes, with a short excerpt.
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { KEYWORD_SPAN, findKeywords, findLiteral, passageAt } from "../../../src/domain/passages/passages.js";

const TEXT = "…the event store keeps every event. Event sourcing is a way to persist state as events.";

describe("findLiteral", () => {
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

  it("finds nothing for a phrase the text does not hold, or an empty one", () => {
    expect(findLiteral(TEXT, "kafka")).toEqual([]);
    expect(findLiteral(TEXT, "")).toEqual([]);
  });

  it("for any text and any piece of it, every reported offset points at that piece", () => {
    fc.assert(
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
          const piece = text.slice(start, end);
          const matches = findLiteral(text, piece);
          expect(matches.length).toBeGreaterThan(0);
          for (const m of matches) {
            expect(text.slice(m.index, m.index + m.length).toLowerCase()).toBe(piece.toLowerCase());
          }
        },
      ),
    );
  });
});

describe("findKeywords", () => {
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
});

describe("KEYWORD_SPAN (#385)", () => {
  it("is the 200 characters the tool's mode description states", () => {
    expect(KEYWORD_SPAN).toBe(200);
  });
});

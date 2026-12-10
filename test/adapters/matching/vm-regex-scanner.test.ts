// The RegexScanner adapter (#23, calibre-mcp #637): matches in text order with their offsets, a
// cap on how many, and a time limit that stops a pattern the guard let through. The cap is the
// rule findPassages applies to literal and keyword matches (#387).
import { describe, expect, it } from "vitest";
import { createVmRegexScanner } from "../../../src/adapters/matching/vm-regex-scanner.js";
import { MAX_MATCHES, findPassages } from "../../../src/domain/passages/passages.js";

describe("createVmRegexScanner", () => {
  it("gives each match's offset and length, skipping empty matches", () => {
    const scanner = createVmRegexScanner();
    expect(scanner.scan({ source: "b*", flags: "gi" }, "abba B", 10)).toEqual({
      ok: true,
      value: {
        matches: [
          { index: 1, length: 2 },
          { index: 5, length: 1 },
        ],
        more: false,
      },
    });
  });

  it("stops at maxMatches and says there were more", () => {
    expect(createVmRegexScanner().scan({ source: "a", flags: "g" }, "aaaa", 3)).toEqual({
      ok: true,
      value: { matches: [0, 1, 2].map((index) => ({ index, length: 1 })), more: true },
    });
  });

  it("stops a pattern that runs past its time limit, well under a second", () => {
    const started = Date.now();
    const result = createVmRegexScanner(100).scan({ source: ".*.*.*x", flags: "g" }, ".".repeat(20_000), 10);
    expect(result).toEqual({ ok: false, error: { code: "pattern_timeout", pattern: ".*.*.*x", seconds: 0.1 } });
    expect(Date.now() - started).toBeLessThan(900);
  });

  it.each([MAX_MATCHES - 1, MAX_MATCHES, MAX_MATCHES + 1, MAX_MATCHES * 2])(
    "caps %i matches by the rule findPassages uses",
    (n) => {
      const text = "x ".repeat(n);
      expect(createVmRegexScanner().scan({ source: "x", flags: "gi" }, text, MAX_MATCHES)).toEqual({
        ok: true,
        value: findPassages(text, "x", "literal"),
      });
    },
  );
});

// A Category's item names tested in one context under one time limit (#451): one context per name
// cost 12.1 s for 30,000 names (measured 2026-12-10).
describe("createVmRegexScanner matchingIndexes", () => {
  it("gives the indexes of the texts the regex matches anywhere, in order", () => {
    const names = ["Robert C. Martin", "Jane Austen", "MARTIN, George", "Martina"];
    expect(createVmRegexScanner().matchingIndexes({ source: "martin", flags: "gi" }, names)).toEqual({
      ok: true,
      value: [0, 2, 3],
    });
  });

  it("matches each text from its start, though the regex is global", () => {
    expect(createVmRegexScanner().matchingIndexes({ source: "^a", flags: "gi" }, ["ab", "ab", "ab"])).toEqual({
      ok: true,
      value: [0, 1, 2],
    });
  });

  it("gives none for an empty list", () => {
    expect(createVmRegexScanner().matchingIndexes({ source: "a", flags: "gi" }, [])).toEqual({ ok: true, value: [] });
  });

  it("tests 30,000 names in well under a second", () => {
    const names = Array.from({ length: 30_000 }, (_, i) => `Author ${i}`);
    const started = Date.now();
    const result = createVmRegexScanner().matchingIndexes({ source: String.raw`author 2999\d$`, flags: "gi" }, names);
    expect(result).toEqual({
      ok: true,
      value: [29_990, 29_991, 29_992, 29_993, 29_994, 29_995, 29_996, 29_997, 29_998, 29_999],
    });
    expect(Date.now() - started).toBeLessThan(1000);
  });

  it("stops the whole list at one time limit", () => {
    const names = Array.from({ length: 50 }, () => ".".repeat(5000));
    const started = Date.now();
    const result = createVmRegexScanner(100).matchingIndexes({ source: ".*.*.*x", flags: "gi" }, names);
    expect(result).toEqual({ ok: false, error: { code: "pattern_timeout", pattern: ".*.*.*x", seconds: 0.1 } });
    expect(Date.now() - started).toBeLessThan(900);
  });
});

describe("createVmRegexScanner failures that are bugs", () => {
  it("throws, not pattern_timeout, for a regex the guard would have refused", () => {
    expect(() => createVmRegexScanner().matchingIndexes({ source: "(", flags: "g" }, ["a"])).toThrow(
      /Invalid regular expression/,
    );
  });
});

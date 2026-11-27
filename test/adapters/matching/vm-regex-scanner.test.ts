// The RegexScanner adapter (#23, calibre-mcp #637): matches in text order with their offsets, a
// cap on how many, and a time limit that stops a pattern the guard let through.
import { describe, expect, it } from "vitest";
import { createVmRegexScanner } from "../../../src/adapters/matching/vm-regex-scanner.js";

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
});

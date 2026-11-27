// The one helper a user's regex compiles through (#23, calibre-mcp #637): patterns prone to
// catastrophic backtracking are refused at once with a reason; the rest compile with the flags
// the RegexScanner needs.
import { describe, expect, it } from "vitest";
import { compileSafeRegex } from "../../../src/domain/passages/safe-regex.js";

describe("compileSafeRegex", () => {
  it("compiles a plain pattern case-insensitively, global, with PCRE inline flags folded in", () => {
    expect(compileSafeRegex(String.raw`event\s+sourc(e|ing)`)).toEqual({
      ok: true,
      value: { source: String.raw`event\s+sourc(e|ing)`, flags: "gi" },
    });
    expect(compileSafeRegex(String.raw`(?m)^Chapter \d+`)).toEqual({
      ok: true,
      value: { source: String.raw`^Chapter \d+`, flags: "gim" },
    });
  });

  it.each([String.raw`(a+)+$`, String.raw`(\w+\s?)*$`, "(a|aa)+b", "((ab)*)+", "(x{2,})*", "(?:a*)*"])(
    "refuses a quantified group that holds a quantifier or an alternation: %s",
    (pattern) => {
      const result = compileSafeRegex(pattern);
      expect(result).toMatchObject({ ok: false, error: { code: "invalid_pattern", pattern } });
      expect(!result.ok && result.error.reason).toMatch(/nested/);
    },
  );

  it.each([String.raw`\(a+\)+`, "[(]a+[)]+", String.raw`(chapter|part) \d+`, "(ab)+", String.raw`[a+]+`])(
    "accepts parentheses and quantifiers that cannot nest: %s",
    (pattern) => {
      expect(compileSafeRegex(pattern).ok).toBe(true);
    },
  );

  it("refuses a backreference, which no time-safe engine supports", () => {
    expect(compileSafeRegex(String.raw`(\w)\1`)).toMatchObject({
      ok: false,
      error: { reason: expect.stringMatching(/backreference/) },
    });
    expect(compileSafeRegex(String.raw`(?<w>a)\k<w>`)).toMatchObject({ ok: false, error: { code: "invalid_pattern" } });
  });

  it("refuses a malformed pattern with the engine's reason, and a pattern over 200 characters", () => {
    expect(compileSafeRegex("(")).toMatchObject({ ok: false, error: { code: "invalid_pattern" } });
    expect(compileSafeRegex("(?x)a")).toMatchObject({
      ok: false,
      error: { reason: expect.stringMatching(/inline flag/) },
    });
    expect(compileSafeRegex("a".repeat(201))).toMatchObject({
      ok: false,
      error: { reason: expect.stringMatching(/200/) },
    });
  });
});

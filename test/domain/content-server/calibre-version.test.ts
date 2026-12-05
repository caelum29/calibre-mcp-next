// Calibre version parsing + comparison (#499, D-029): the version gate for 9.18-only calls.
// Adapted from the old calibredb-stdout parser: the version now comes from the Server header.

import { describe, expect, it } from "vitest";
import { isAtLeast, isKnownOlder, parseServerHeader } from "../../../src/domain/content-server/calibre-version.js";

// Calibre 9.19.0's Content Server sends `Server: calibre 9.19.0` (recorded in the Test library fixtures).
describe("parseServerHeader (#499)", () => {
  it.each([
    ["calibre 9.19.0", "9.19.0"],
    ["calibre 9.18", "9.18"],
    ["calibre 9.11", "9.11"],
    ["calibre 10.0", "10.0"],
    ["calibre 9.18.1", "9.18.1"],
  ])("should_read_the_version_from_the_header_%j", (header, text) => {
    const v = parseServerHeader(header);
    expect(v === "unknown" ? v : v.text).toBe(text);
  });

  it("should_keep_the_numeric_parts_of_a_three_part_version", () => {
    expect(parseServerHeader("calibre 9.18.1")).toEqual({
      text: "9.18.1",
      major: 9,
      minor: 18,
      patch: 1,
    });
  });

  it.each([[undefined], [""], ["calibre"], ["calibre beta"], ["nginx/1.25"], ["Usage: calibredb command"]])(
    "should_return_unknown_for_a_header_that_is_%j",
    (header) => {
      expect(parseServerHeader(header)).toBe("unknown");
    },
  );
});

const v = (s: string) => {
  const p = parseServerHeader(`calibre ${s}`);
  if (p === "unknown") throw new Error(`fixture ${s} did not parse`);
  return p;
};

describe("isAtLeast (#499)", () => {
  it.each([
    ["9.18", true],
    ["9.18.1", true],
    ["10.0", true],
    ["9.11", false],
    ["9.9", false],
    ["8.99", false],
  ])("should_compare_%s_against_9_18_numerically", (found, ok) => {
    expect(isAtLeast(v(found), "9.18")).toBe(ok);
  });
});

// #181: the gate of one item's Note (7.0) and of the Note search (9.18); an unknown version goes ahead.
describe("isKnownOlder", () => {
  it.each([
    ["6.29.0", "7.0", true],
    ["7.0", "7.0", false],
    ["7.0.1", "7.0", false],
    ["9.17", "9.18", true],
    ["9.18", "9.18", false],
    ["10.0", "9.18", false],
  ])("says %s is older than %s: %s", (found, since, older) => {
    expect(isKnownOlder(v(found), since)).toBe(older);
  });

  it("lets an unknown version go ahead", () => {
    expect(isKnownOlder("unknown", "7.0")).toBe(false);
  });
});

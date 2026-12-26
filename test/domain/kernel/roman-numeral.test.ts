// Roman numerals of chapter headings and volume numbers (#862): the canonical forms up to 200 only.
import { describe, expect, it } from "vitest";
import { romanToInt } from "../../../src/domain/kernel/roman-numeral.js";

describe("romanToInt", () => {
  it.each([
    ["I", 1],
    ["iv", 4],
    ["IX", 9],
    ["XIV", 14],
    ["XLIX", 49],
    ["LXXXVIII", 88],
    ["XCV", 95],
    ["CXC", 190],
    ["CC", 200],
  ])("should_read_%s_as_%i", (raw, value) => {
    expect(romanToInt(raw)).toBe(value);
  });

  it.each(["", "IIII", "VV", "IC", "ABC", "CCI", "MIX"])("should_read_%j_as_no_number", (raw) => {
    expect(romanToInt(raw)).toBeNull();
  });
});

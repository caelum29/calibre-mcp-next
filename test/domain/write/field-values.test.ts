// Ported from the Old server test/domain/book-fields.test.ts (ADR-0017): value equality of one
// Field's before and after, so an unchanged Field is never a phantom diff (#202).
import { describe, it, expect } from "vitest";
import { sameFieldValue } from "../../../src/domain/write/field-values.js";

describe("sameFieldValue", () => {
  it.each([
    ["equal strings", "a", "a"],
    ["equal numbers", 4, 4],
    ["null and undefined (both empty)", null, undefined],
    ["equal lists", ["A", "B"], ["A", "B"]],
    ["empty lists", [], []],
    ["maps with keys in a different order", { isbn: "1", doi: "d" }, { doi: "d", isbn: "1" }],
    ["empty maps", {}, {}],
    ["an empty list and absent", [], null],
    ["absent and an empty list", undefined, []],
    ["an empty string and absent", "", null],
    ["absent and an empty string", undefined, ""],
    ["an empty map and absent", {}, undefined],
    ["an empty list and an empty string", [], ""],
    ["an empty map and an empty list", {}, []],
  ])("treats %s as the same value", (_label, a, b) => {
    expect(sameFieldValue(a, b)).toBe(true);
  });

  it.each([
    ["different strings", "a", "b"],
    ["a value and empty", "a", null],
    ["empty and a value", undefined, "a"],
    ["the same names in a different order", ["A", "B"], ["B", "A"]],
    ["lists of different length", ["A"], ["A", "B"]],
    ["a longer list against a prefix", ["A", "B"], ["A"]],
    ["lists differing in one element", ["A", "B"], ["A", "C"]],
    ["a list and a scalar", ["A"], "A"],
    ["a scalar and a list", "A", ["A"]],
    ["a list and a map", ["1"], { 0: "1" }],
    ["maps with a different value", { isbn: "1" }, { isbn: "2" }],
    ["maps where only one key differs", { isbn: "1", doi: "d" }, { isbn: "1", doi: "x" }],
    ["a map with an extra key", { isbn: "1" }, { isbn: "1", doi: "d" }],
    ["maps with different keys of the same count", { isbn: undefined }, { doi: undefined }],
    ["a map and empty", { isbn: "1" }, null],
    ["empty and a map", null, { isbn: "1" }],
    ["a map and a string with the same indexed content", { 0: "x" }, "x"],
    ["a string and a map with the same indexed content", "x", { 0: "x" }],
    ["a number and its string form", 4, "4"],
  ])("treats %s as different", (_label, a, b) => {
    expect(sameFieldValue(a, b)).toBe(false);
  });
});

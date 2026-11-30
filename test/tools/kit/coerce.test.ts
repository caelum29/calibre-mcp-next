// Domain-function seam: the input-coercion helpers. Started as the Old server's coerce tests
// (ADR-0017); the examples of issue #16 are added at the end.
import { describe, expect, it } from "vitest";
import { z } from "zod";
import {
  CoercedBool,
  CoercedInt,
  CoercedNumber,
  jsonArray,
  jsonRecord,
  limitParam,
} from "../../../src/tools/kit/coerce.js";

describe("CoercedBool", () => {
  it("treats the string 'false' as false (the -32602 trap)", () => {
    expect(CoercedBool().parse("false")).toBe(false);
  });
  it("treats '1'/'true'/true as true", () => {
    expect(CoercedBool().parse("1")).toBe(true);
    expect(CoercedBool().parse("true")).toBe(true);
    expect(CoercedBool().parse(true)).toBe(true);
  });
  it.each(["0", "no", "off", "", " FALSE ", 0])("treats %j as false", (input) => {
    expect(CoercedBool().parse(input)).toBe(false);
  });
  it("rejects a word it does not know instead of guessing", () => {
    expect(CoercedBool().safeParse("maybe").success).toBe(false);
  });
});

describe("CoercedInt", () => {
  it("coerces a numeric string", () => {
    expect(CoercedInt().parse("42")).toBe(42);
  });
  it("rejects a string that is not a number", () => {
    expect(CoercedInt().safeParse("forty").success).toBe(false);
  });
  // z.coerce.number() alone would read these as 0 or 1 without a word.
  it.each(["", "  ", null, true, false, [], "1e400"])("rejects %j instead of reading it as a number", (input) => {
    expect(CoercedInt().safeParse(input).success).toBe(false);
  });
  it("reads a numeric string with spaces around it", () => {
    expect(CoercedInt().parse(" 7 ")).toBe(7);
  });
});

describe("CoercedNumber", () => {
  it("coerces a numeric string with a fraction", () => {
    expect(CoercedNumber().parse(" 4.5 ")).toBe(4.5);
  });
  it.each(["", "  ", "four", null, true])("rejects %j instead of reading it as a number", (input) => {
    expect(CoercedNumber().safeParse(input).success).toBe(false);
  });
});

describe("jsonArray", () => {
  it("parses a JSON-string array", () => {
    expect(jsonArray(z.string()).parse('["a","b"]')).toEqual(["a", "b"]);
  });
  it("accepts a real array unchanged", () => {
    expect(jsonArray(z.string()).parse(["a"])).toEqual(["a"]);
  });
});

describe("jsonRecord", () => {
  it("accepts a real object unchanged", () => {
    expect(jsonRecord(z.string()).parse({ a: "b" })).toEqual({ a: "b" });
  });
  it("parses a JSON-string object (the -32602 case)", () => {
    expect(jsonRecord(z.string()).parse('{"tags":"rust"}')).toEqual({ tags: "rust" });
  });
  it("validates values against the inner schema", () => {
    const union = z.union([z.string(), z.array(z.string())]);
    expect(jsonRecord(union).parse('{"tags":["a","b"]}')).toEqual({ tags: ["a", "b"] });
  });
});

describe("limitParam", () => {
  it("clamps above the max", () => {
    expect(limitParam(50, 20).parse("999")).toBe(50);
  });
  it("defaults when omitted", () => {
    expect(limitParam(50, 20).parse(undefined)).toBe(20);
  });
  it("defaults on garbage instead of throwing", () => {
    expect(limitParam(50, 20).parse("abc")).toBe(20);
  });
  // A value below 1 falls back to the default, never a silent 1.
  it.each([0, -5, 0.5, -0.5, "0", "-5"])("falls back to the default for %j", (input) => {
    expect(limitParam(50, 20).parse(input)).toBe(20);
  });
  it("takes 0 when the minimum is 0, but never reads an empty or null value as 0", () => {
    expect(limitParam(100, 20, 0).parse(0)).toBe(0);
    expect(limitParam(100, 20, 0).parse("0")).toBe(0);
    expect(limitParam(100, 20, 0).parse("")).toBe(20);
    expect(limitParam(100, 20, 0).parse(null)).toBe(20);
    expect(limitParam(100, 20, 0).parse(-1)).toBe(20);
  });
  it("still truncates fractions >= 1 and clamps to max", () => {
    expect(limitParam(50, 20).parse(1.9)).toBe(1);
    expect(limitParam(50, 20).parse("1")).toBe(1);
    expect(limitParam(50, 20).parse(51)).toBe(50);
  });
});

describe("issue #16 examples", () => {
  const args = z.object({ limit: limitParam(50, 20), ids: jsonArray(z.number()), exact: CoercedBool() });

  it("reads limit '5', ids '[1,2]' and exact 'false' as 5, [1, 2] and false", () => {
    expect(args.parse({ limit: "5", ids: "[1,2]", exact: "false" })).toEqual({ limit: 5, ids: [1, 2], exact: false });
  });

  it("rejects an unparsable JSON string with an issue on that argument", () => {
    const result = args.safeParse({ ids: "[1,", exact: true });
    expect(result.success).toBe(false);
    expect(result.error?.issues.map((i) => i.path)).toEqual([["ids"]]);
  });
});

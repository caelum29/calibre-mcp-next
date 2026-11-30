// Ported from the Old server test/calibre/pubdate-partial-423.test.ts (ADR-0017): partial pubdates
// normalise to the first day, independent of today's date (#423). The tool-level case became a
// use-case example in test/app/update-book.test.ts.
import { describe, it, expect } from "vitest";
import { normalisePubdate } from "../../../src/domain/write/pubdate.js";

describe("#423 partial pubdate", () => {
  it("YYYY → YYYY-01-01", () => {
    expect(normalisePubdate("2020")).toBe("2020-01-01");
  });
  it("YYYY-MM → YYYY-MM-01", () => {
    expect(normalisePubdate("2020-05")).toBe("2020-05-01");
  });
  it("a full date passes through untouched", () => {
    expect(normalisePubdate("2020-05-17")).toBe("2020-05-17");
    expect(normalisePubdate("2020-05-17T00:00:00+00:00")).toBe("2020-05-17T00:00:00+00:00");
  });
  it("trims a partial date before it pins it", () => {
    expect(normalisePubdate(" 2020 ")).toBe("2020-01-01");
  });
  it("pads a one-digit month", () => {
    expect(normalisePubdate("2020-1")).toBe("2020-01-01");
  });
  it.each(["2020-12", "2020-01"])("pins %s, a real month at either end", (value) => {
    expect(normalisePubdate(value)).toBe(`${value}-01`);
  });
  it.each(["2020-13", "2020-00", "x2020", "2020x", "20201", "2020-05x", "x2020-05", "May 2020"])(
    "leaves %s as typed",
    (value) => {
      expect(normalisePubdate(value)).toBe(value);
    },
  );
});

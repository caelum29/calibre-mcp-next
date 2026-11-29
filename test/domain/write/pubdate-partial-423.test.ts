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
});

// Characterization of chapterNumber for Roman-numeral and CJK headings, including the
// rejected forms (non-canonical Roman, zero, out-of-range). Pins current behaviour.
import { describe, expect, it } from "vitest";
import { chapterNumber } from "../../../../src/domain/outline/structure/chapter-numbers.js";

describe("chapterNumber: Roman numerals", () => {
  it("reads a subtractive numeral", () => {
    expect(chapterNumber("IX. Title")).toBe(9);
  });
  it("reads a two-letter-plus numeral", () => {
    expect(chapterNumber("XIV. Title")).toBe(14);
  });
  it("rejects a non-canonical numeral", () => {
    expect(chapterNumber("IIII. Title")).toBeNull();
  });
  it("rejects a numeral above 200", () => {
    expect(chapterNumber("CCI. Title")).toBeNull();
  });
});

describe("chapterNumber: CJK numerals", () => {
  it("reads a bare ten", () => {
    expect(chapterNumber("第十章")).toBe(10);
  });
  it("reads a compound number", () => {
    expect(chapterNumber("第二十三章")).toBe(23);
  });
  it("reads a hundred", () => {
    expect(chapterNumber("第一百章")).toBe(100);
  });
  it("reads the alternative two", () => {
    expect(chapterNumber("第两百章")).toBe(200);
  });
  it("reads full-width digits", () => {
    expect(chapterNumber("第１２章")).toBe(12);
  });
  it("reads a spaced ASCII digit", () => {
    expect(chapterNumber("第 5 章")).toBe(5);
  });
  it("reads a Markdown CJK heading", () => {
    expect(chapterNumber("## 十二 · x")).toBe(12);
  });
  it("rejects ASCII zero", () => {
    expect(chapterNumber("第0章")).toBeNull();
  });
  it("rejects the zero numeral", () => {
    expect(chapterNumber("第〇章")).toBeNull();
  });
  it("rejects a thousand", () => {
    expect(chapterNumber("第一千章")).toBeNull();
  });
  it("rejects a bare unit above 999", () => {
    expect(chapterNumber("第千章")).toBeNull();
  });
});

// Characterization of front-matter.ts edge branches (anchorNumber token forms, fenced and
// punctuation-only headings, run/anchor rules). Pins current behaviour.
import { describe, expect, it } from "vitest";
import {
  anchorNumber,
  cleanHeading,
  leadingFrontMatter,
} from "../../../../src/domain/outline/structure/front-matter.js";
import { frontMatterEnd } from "../front-matter-end.js";

const BIG = "x".repeat(3000);
const TAIL = "y".repeat(40_000);

describe("anchorNumber edge cases", () => {
  it("returns null for a Roman part token outside I-IV", () => {
    expect(anchorNumber("Part X")).toBeNull();
  });
  it("reads a Roman part and a digit part", () => {
    expect(anchorNumber("Part IV")).toBe(4);
    expect(anchorNumber("Part 3: x")).toBe(3);
  });
  it("rejects sub-numbering and a numeric title longer than 80 chars", () => {
    expect(anchorNumber("1.2 Sub")).toBeNull();
    expect(anchorNumber(`1 ${"x".repeat(90)}`)).toBeNull();
  });
  it("reads a bare digit and rejects plain words", () => {
    expect(anchorNumber("7")).toBe(7);
    expect(anchorNumber("hello")).toBeNull();
  });
});

describe("cleanHeading", () => {
  it("unwraps chapter-number boxes", () => {
    expect(cleanHeading("[ 1 ]")).toBe("1");
  });
});

describe("leadingFrontMatter edge cases", () => {
  it("ignores punctuation-only headings and headings inside fences", () => {
    const text = "# ---\n## ***\n```\n# 1 fenced\n```\n~~~\n# 2\n~~~\n";
    expect(leadingFrontMatter(text)).toEqual({ end: 0, rule: "none" });
  });
  it("starts the body at a Part heading that precedes Chapter 1", () => {
    const text = `# Book\n${BIG}\n## Part I\nabc\n# Chapter 1\n${BIG}\n# Chapter 2\n${BIG}${TAIL}`;
    expect(leadingFrontMatter(text)).toEqual({ end: 3008, rule: "anchor", heading: "Part I" });
  });
  it("takes the longest-gap occurrence when a Part heading is far from Chapter 1", () => {
    const text = `# Book\n${BIG}\n# Part I\n${BIG}\n# Chapter 1\n${BIG}\n# Chapter 2\n${BIG}${TAIL}`;
    // looks odd: the Part heading itself counts as a first-chapter anchor, so it wins over Chapter 1
    expect(leadingFrontMatter(text)).toEqual({ end: 3008, rule: "anchor", heading: "Part I" });
  });
  it("anchors on a plain Chapter 1 heading", () => {
    expect(leadingFrontMatter(`# Book\n${BIG}\n# Chapter 1\n${BIG}${TAIL}`)).toEqual({
      end: 3008,
      rule: "anchor",
      heading: "Chapter 1",
    });
  });
  it("anchors on a bare numbered heading", () => {
    const text = `# Book\n${BIG}\n# 1 First\n${BIG}\n# 2 Second\n${BIG}${TAIL}`;
    expect(leadingFrontMatter(text)).toEqual({ end: 3008, rule: "anchor", heading: "1 First" });
  });
  it("does not anchor on a numbered heading longer than 80 chars", () => {
    const text = `# Book\n${BIG}\n# 1 ${"x".repeat(90)}\n${BIG}${TAIL}`;
    expect(leadingFrontMatter(text)).toEqual({ end: 0, rule: "none" });
  });
  it("claims nothing when Chapter 1 is the first heading at offset 0", () => {
    expect(leadingFrontMatter(`# Chapter 1\n${BIG}`)).toEqual({ end: 0, rule: "none" });
  });
  it("ends the run at the first body section after named front matter", () => {
    const text = `# Title\nabc\n# Preface\n${BIG}\n# Foundations\n${BIG}${TAIL}`;
    expect(leadingFrontMatter(text)).toEqual({ end: 3023, rule: "run", heading: "Foundations" });
  });
  it("ends the run after short unnamed stubs", () => {
    const text = `# Title\nabc\n# Foundations\n${BIG}${TAIL}`;
    expect(leadingFrontMatter(text)).toEqual({ end: 12, rule: "run", heading: "Foundations" });
  });
  it("lets named front matter absorb its subsections", () => {
    expect(leadingFrontMatter(`# Title\nabc\n# Preface\n## sub\n${BIG}`)).toEqual({ end: 0, rule: "none" });
  });
  it("claims nothing for a contents-only list that never reaches a body", () => {
    expect(leadingFrontMatter("# Contents\n## a\n## b\n")).toEqual({ end: 0, rule: "none" });
  });
  it("claims nothing when the first body heading is at offset 0", () => {
    expect(leadingFrontMatter(`# Foundations\n${BIG}${TAIL}`)).toEqual({ end: 0, rule: "none" });
  });
  it("rejects a run boundary deeper than the cap", () => {
    expect(leadingFrontMatter(`# Preface\nabc\n# Foundations\n${BIG}\n${"y".repeat(60_000)}`)).toEqual({
      end: 14,
      rule: "run",
      heading: "Foundations",
    });
  });
});

describe("frontMatterEnd", () => {
  it("takes the later of the first chapter and the heading boundary", () => {
    expect(frontMatterEnd(`# Book\n${BIG}\n# Chapter 1\n${BIG}${TAIL}`)).toBe(3008);
  });
});

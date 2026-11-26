// Characterization of chapters.ts text detectors: setext/ATX structural headings,
// bare "Chapter N" enrichment and duplicate-number handling. Pins current behaviour.
import { describe, expect, it } from "vitest";
import { detectChapters } from "../../../src/domain/structure/chapters.js";

describe("detectChapters structural headings", () => {
  it("reads setext headings", () => {
    expect(detectChapters("Title\n=====\nbody\n\nOther\n-----\nmore")).toEqual({
      chapters: [
        { n: 1, heading: "Title", startChar: 0, endChar: 18 },
        { n: 2, heading: "Other", startChar: 18, endChar: 34 },
      ],
      hasToc: false,
      detector: "structural",
    });
  });
  it("keeps only the first of repeated titles at the shallowest usable depth", () => {
    expect(detectChapters("# A\n\n# A\n\n## B\n\n# A").chapters).toEqual([
      { n: 1, heading: "A", startChar: 0, endChar: 10 },
      { n: 2, heading: "B", startChar: 10, endChar: 19 },
    ]);
  });
  it("ignores fenced headings", () => {
    expect(detectChapters("```\n# not\n```\nText\n```\ncode\n```\n# Only\n").chapters).toEqual([
      { n: 1, heading: "Only", startChar: 32, endChar: 39 },
    ]);
  });
  it("rejects bare-digit-led and punctuation-only ATX titles", () => {
    expect(detectChapters("# 5 Setup\n# ***\n# Real\n").chapters).toEqual([
      { n: 1, heading: "Real", startChar: 16, endChar: 23 },
    ]);
  });
});

describe("detectChapters numeric headings", () => {
  it("appends the title found past blank lines to a bare heading", () => {
    expect(detectChapters("Chapter 1\n\n\nThe Title\nbody\nChapter 2\n1234\nbody").chapters).toEqual([
      { n: 1, heading: "Chapter 1 — The Title", startChar: 0, endChar: 27 },
      { n: 2, heading: "Chapter 2", startChar: 27, endChar: 46 },
    ]);
  });
  it("keeps bare headings whose following lines are not title-like", () => {
    const text =
      "Chapter 1\nWhat comes next is quite a long title that should still be at most eighty characters!!\nChapter 2\n...\nChapter 3\n\n\n\n\n\nfar";
    expect(detectChapters(text).chapters).toEqual([
      { n: 1, heading: "Chapter 1", startChar: 0, endChar: 97 },
      { n: 2, heading: "Chapter 2", startChar: 97, endChar: 111 },
      { n: 3, heading: "Chapter 3", startChar: 111, endChar: 129 },
    ]);
  });
  it("keeps the largest-body occurrence of a repeated number", () => {
    const text = `Chapter 1\nx\nChapter 1 ........ 5\nChapter 1\n${"z".repeat(600)}\nChapter 1\nbody`;
    expect(detectChapters(text).chapters).toEqual([{ n: 1, heading: "Chapter 1", startChar: 33, endChar: 658 }]);
  });
  it("prefers an earlier titled duplicate of a bare winner", () => {
    const text = "Chapter 1 Intro\nbody\nChapter 1 Intro\nbody body body body\nChapter 2 Two\nx";
    expect(detectChapters(text).chapters).toEqual([
      { n: 1, heading: "Chapter 1 Intro", startChar: 21, endChar: 57 },
      { n: 2, heading: "Chapter 2 Two", startChar: 57, endChar: 72 },
    ]);
  });
});

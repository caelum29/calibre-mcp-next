// #695: section spans per book, stored for display (not embedded). Spans come from the PDF
// outline, else the EPUB TOC, else the chapter detectors; they share the chunks' character
// coordinates, and a hit's section is the deepest span that contains its offset.

import { describe, expect, it } from "vitest";
import { buildOutline } from "../../../../src/domain/outline/book-outline.js";
import type { EpubToc } from "../../../../src/domain/outline/epub-toc.js";
import type { OutlineEntry } from "../../../../src/domain/outline/pdf-outline.js";
import { bookSections, type SectionRange } from "../../../../src/domain/outline/structure/sections.js";
import { sectionPathAt } from "../../../../src/domain/outline/place.js";

const prose = (topic: string, n: number) => `The ${topic} section explains one idea in plain words. `.repeat(n);

// A paged PDF text: title page, contents, two parts with nested sections, an index.
const PAGES = [
  "Becoming Reliable\nA Field Guide\n",
  "Contents\nPart I Basics 3\n1 Getting Started 3\n2 Going Further 4\nPart II Practice 5\nIndex 6\n",
  "Part I Basics\n\n1 Getting Started\n" +
    prose("starting", 20) +
    "\n1.1 Installing\n" +
    prose("install", 20) +
    "\n1.1.1 Prerequisites\n" +
    prose("prerequisite", 10) +
    "\n1.1.1.1 Too Deep\n" +
    prose("deep", 5),
  "2 Going Further\n" + prose("further", 40),
  "Part II Practice\n3 Testing\n" + prose("testing", 40),
  "Index\nabstraction, 12\nagents, 101-105\nbatching, 77\n",
];
const PDF = PAGES.join("\f");
const pageStart = (p: number) => PAGES.slice(0, p - 1).reduce((n, s) => n + s.length + 1, 0);
const at = (line: string, page: number) => PDF.indexOf(`${line}\n`, pageStart(page));

const OUTLINE: OutlineEntry[] = [
  { title: "Becoming Reliable", page: 1, level: 1 },
  { title: "Contents", page: 2, level: 1 },
  { title: "Part I Basics", page: 3, level: 1 },
  { title: "1 Getting Started", page: 3, level: 2 },
  { title: "1.1   Installing", page: 3, level: 3 },
  { title: "1.1.1 Prerequisites", page: 3, level: 4 },
  { title: "1.1.1.1 Too Deep", page: 3, level: 5 },
  { title: "2 Going Further", page: 4, level: 2 },
  { title: "Part II Practice", page: 5, level: 1 },
  { title: "3 Testing", page: 5, level: 2 },
  { title: "Index", page: 6, level: 1 },
];

const brief = (s: SectionRange) => [s.title, s.level, s.charStart, s.charEnd, s.parent];

describe("bookSections: PDF outline (#695)", () => {
  const r = bookSections(PDF, { outline: OUTLINE });

  it("uses the outline as the source", () => {
    expect(r.source).toBe("pdf-outline");
  });

  it("maps levels 1-4 onto title lines, nests them, and drops level 5", () => {
    const furtherAt = at("2 Going Further", 4);
    const part2At = at("Part II Practice", 5);
    const indexAt = at("Index", 6);
    expect(r.sections.map(brief)).toEqual([
      ["Becoming Reliable", 1, 0, at("Contents", 2), null],
      ["Contents", 1, at("Contents", 2), at("Part I Basics", 3), null],
      ["Part I Basics", 1, at("Part I Basics", 3), part2At, null],
      ["1 Getting Started", 2, at("1 Getting Started", 3), furtherAt, 2],
      ["1.1 Installing", 3, at("1.1 Installing", 3), furtherAt, 3],
      ["1.1.1 Prerequisites", 4, at("1.1.1 Prerequisites", 3), furtherAt, 4],
      ["2 Going Further", 2, furtherAt, part2At, 2],
      ["Part II Practice", 1, part2At, indexAt, null],
      ["3 Testing", 2, at("3 Testing", 5), indexAt, 7],
      ["Index", 1, indexAt, PDF.length, null],
    ]);
  });

  it("drops an entry that points before the previous one", () => {
    const outline: OutlineEntry[] = [
      { title: "1 Getting Started", page: 3, level: 1 },
      { title: "Contents", page: 2, level: 1 },
      { title: "2 Going Further", page: 4, level: 1 },
    ];
    const s = bookSections(PDF, { outline });
    expect(s.sections.map((x) => x.title)).toEqual(["1 Getting Started", "2 Going Further"]);
  });

  it("falls back to the chapter detectors when the text has no page breaks", () => {
    const text = `Chapter 1: Roots\n${prose("roots", 30)}\nChapter 2: Leaves\n${prose("leaves", 30)}`;
    const s = bookSections(text, { outline: OUTLINE });
    expect([s.source, s.sections.map((x) => x.title)]).toEqual(["chapters", ["Chapter 1: Roots", "Chapter 2: Leaves"]]);
  });
});

describe("bookSections: EPUB TOC (#695)", () => {
  const PRE = "Preface\n" + prose("preface", 20);
  const CH1 = "\nGetting Started\n" + prose("start", 20) + "\nFirst Steps\n" + prose("steps", 20);
  const CH2 = "\nGoing Further\n" + prose("further", 30);
  const TEXT = PRE + CH1 + CH2;
  const TOC: EpubToc = {
    entries: [
      { title: "Preface", level: 1, href: "pre.xhtml" },
      { title: "Getting Started", level: 1, href: "ch1.xhtml" },
      { title: "First Steps", level: 2, href: "ch1.xhtml", fragment: "steps" },
      { title: "Going Further", level: 1, href: "ch2.xhtml" },
    ],
    anchors: [
      { href: "pre.xhtml", start: 0 },
      { href: "ch1.xhtml", start: PRE.length },
      { href: "ch2.xhtml", start: PRE.length + CH1.length },
    ],
  };
  const r = bookSections(TEXT, { epubToc: TOC });

  it("uses the TOC, snaps a fragment entry to its title line, and nests it", () => {
    const steps = TEXT.indexOf("First Steps\n");
    expect([r.source, r.sections.map(brief)]).toEqual([
      "epub-toc",
      [
        ["Preface", 1, 0, PRE.length, null],
        ["Getting Started", 1, PRE.length, PRE.length + CH1.length, null],
        ["First Steps", 2, steps, PRE.length + CH1.length, 1],
        ["Going Further", 1, PRE.length + CH1.length, TEXT.length, null],
      ],
    ]);
  });

  it("prefers the PDF outline when both are usable", () => {
    expect(bookSections(PDF, { outline: OUTLINE, epubToc: TOC }).source).toBe("pdf-outline");
  });
});

describe("bookSections: chapter-detector fallback (#695)", () => {
  const TEXT = `Chapter 1: Roots\n${prose("roots", 30)}\nChapter 2: Leaves\n${prose("leaves", 30)}`;
  const two = TEXT.indexOf("Chapter 2");

  it("gives level-1 spans from the detected chapters", () => {
    const r = bookSections(TEXT, {});
    expect([r.source, r.sections.map(brief)]).toEqual([
      "chapters",
      [
        ["Chapter 1: Roots", 1, 0, two, null],
        ["Chapter 2: Leaves", 1, two, TEXT.length, null],
      ],
    ]);
  });

  it("returns no source and no spans for a text without structure", () => {
    const text = prose("flat", 50);
    expect(bookSections(text, {})).toEqual({
      source: null,
      sections: [],
    });
  });
});

describe("buildOutline: the Front matter of a PDF outline (#695, #625)", () => {
  it("marks a book-title outline entry ahead of the front matter as front (#625, book 1075 shape)", () => {
    const front = [
      "The Lamp Room Handbook\n",
      "brief contents\nLighting the lamp 1\nFuel 40\n",
      "contents\n1 Inside the lamp room 1\n2 Fuel 40\n",
      "foreword\n" + prose("foreword", 6),
      "preface\n" + prose("preface", 6),
    ];
    const body = ["1 Inside the lamp room\n" + prose("introduction", 60), "2 Fuel\n" + prose("fuel", 60)];
    const pages = [...front, ...body];
    const text = pages.join("\f");
    const starts = pages.map((_, i) => pages.slice(0, i).reduce((n, s) => n + s.length + 1, 0));
    const outline: OutlineEntry[] = [
      { title: "The Lamp Room Handbook", page: 1, level: 1 },
      { title: "brief contents", page: 2, level: 1 },
      { title: "contents", page: 3, level: 1 },
      { title: "foreword", page: 4, level: 1 },
      { title: "preface", page: 5, level: 1 },
      { title: "1 Inside the lamp room", page: 6, level: 1 },
      { title: "2 Fuel", page: 7, level: 1 },
    ];
    const { sections } = buildOutline(text, { pdfOutline: outline });
    expect(sections.map((s) => [s.title, s.charStart, s.frontMatter])).toEqual([
      ["The Lamp Room Handbook", 0, true],
      ["brief contents", starts[1], true],
      ["contents", starts[2], true],
      ["foreword", starts[3], true],
      ["preface", starts[4], true],
      ["1 Inside the lamp room", starts[5], false],
      ["2 Fuel", starts[6], false],
    ]);
  });
});

describe("sectionPathAt (#695)", () => {
  const { sections } = bookSections(PDF, { outline: OUTLINE });
  const path = (offset: number) => sectionPathAt(sections, offset).map((s) => s.title);

  it("returns the chain from the top level to the deepest span holding the offset", () => {
    expect(path(at("1.1.1 Prerequisites", 3) + 40)).toEqual([
      "Part I Basics",
      "1 Getting Started",
      "1.1 Installing",
      "1.1.1 Prerequisites",
    ]);
  });

  it("puts an offset at a section start in that section, not the one before", () => {
    expect(path(at("2 Going Further", 4))).toEqual(["Part I Basics", "2 Going Further"]);
  });

  it("labels front matter rows too", () => {
    expect(path(0)).toEqual(["Becoming Reliable"]);
  });

  it("returns [] outside every span (text end, negative offset)", () => {
    expect([path(PDF.length), path(-1)]).toEqual([[], []]);
  });
});

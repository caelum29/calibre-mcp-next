// #790: pdftotext can write a heading as the section number, an empty line, then the title.
// The section starts at the number's line, not at the top of the PDF page.

import { describe, expect, it } from "vitest";
import { epubTocChapters, type EpubToc } from "../../../src/domain/outline/epub-toc.js";
import { findTitleLine, outlineChapters, type OutlineEntry } from "../../../src/domain/outline/pdf-outline.js";
import { sectionPathAt } from "../../../src/domain/outline/place.js";
import { bookSections } from "../../../src/domain/outline/structure/sections.js";

const find = (text: string, title: string) => findTitleLine(text, { start: 0, end: text.length }, title);

describe("findTitleLine: the number and the title on two lines (#790)", () => {
  it("starts at the number's line and ends at the title's line", () => {
    const text = "Prose.\n\n1.2\n\nAnchor drills\nMore prose.\n";
    expect(find(text, "1.2 Anchor drills")).toEqual({ start: text.indexOf("1.2"), last: text.indexOf("Anchor") });
  });

  it("does not join a page number with a running header that has its own number", () => {
    expect(find("1\n2 Anchor drills and more\n", "1.2 Anchor drills")).toBeNull();
  });

  it("does not take a longer section number's line for a shorter one", () => {
    expect(find("10.2.1\nAnother heading\n", "10.2.10 Upkeep")).toBeNull();
  });
});

// page 1 opens 1.1; on page 2 the end of 1.1 sits above 1.2 and 1.2.1, both split
const PAGE_1 = "1.1 Harbour at dusk\nThe opening prose of the section.\n";
const PAGE_2 =
  "The end of section 1.1 reads on here.\n\n1.2\n\nAnchor drills\nProse about drills.\n\n" +
  "1.2.1\n\nSpare bulbs on the stairs\nProse about bulbs.\n";
const PDF = `${PAGE_1}\f${PAGE_2}`;
const page2 = PDF.indexOf("\f") + 1;

const OUTLINE: OutlineEntry[] = [
  { title: "1.1 Harbour at dusk", page: 1, level: 1 },
  { title: "1.2 Anchor drills", page: 2, level: 1 },
  { title: "1.2.1 Spare bulbs on the stairs", page: 2, level: 2 },
];

describe("bookSections: split headings on one page (#790)", () => {
  it("starts each section at its own number line", () => {
    const starts = bookSections(PDF, { outline: OUTLINE }).sections.map((s) => s.charStart);
    expect(starts).toEqual([0, PDF.indexOf("1.2\n"), PDF.indexOf("1.2.1\n")]);
  });

  it("names the text above the heading after the section before it", () => {
    const { sections } = bookSections(PDF, { outline: OUTLINE });
    expect(sectionPathAt(sections, page2).map((s) => s.title)).toEqual(["1.1 Harbour at dusk"]);
  });

  it("does not move a section to a lone number that is not its own", () => {
    const text = `${PAGE_1}\f12\n\nAnchor drills\nProse under a running header.\n`;
    const { sections } = bookSections(text, { outline: OUTLINE.slice(0, 2) });
    expect(sections[1]?.charStart).toBe(text.indexOf("12\n"));
  });
});

// the child's title begins with the parent's title line, so only skipping that line tells them apart
const PARENT_AND_CHILD = "2\n\nMoorings\nProse.\n\nMoorings in detail\nMore prose.\n";
const childLine = (text: string) => text.indexOf("Moorings in detail");

describe("a split heading takes both of its lines (#790)", () => {
  const entries: OutlineEntry[] = [
    { title: "2 Moorings", page: 2, level: 1 },
    { title: "Moorings in detail", page: 2, level: 1 },
  ];
  const text = `Cover\n\f${PARENT_AND_CHILD}`;
  const expected = [text.indexOf("2\n"), childLine(text)];

  it("in the sections of a PDF outline", () => {
    expect(bookSections(text, { outline: entries }).sections.map((s) => s.charStart)).toEqual(expected);
  });

  it("in the chapters of a PDF outline", () => {
    expect(outlineChapters(text, entries)?.map((c) => c.startChar)).toEqual(expected);
  });

  const toc: EpubToc = {
    anchors: [
      { href: "cover.xhtml", start: 0 },
      { href: "ch2.xhtml", start: 7 },
    ],
    entries: [
      { title: "2 Moorings", href: "ch2.xhtml", fragment: "c2", level: 1 },
      { title: "Moorings in detail", href: "ch2.xhtml", fragment: "detail", level: 1 },
    ],
  };
  const epub = `Cover\n\n${PARENT_AND_CHILD}`;
  const epubExpected = [epub.indexOf("2\n"), childLine(epub)];

  it("in the sections of EPUB fragment entries", () => {
    expect(bookSections(epub, { epubToc: toc }).sections.map((s) => s.charStart)).toEqual(epubExpected);
  });

  it("in the chapters of EPUB fragment entries", () => {
    expect(epubTocChapters(epub, toc)?.map((c) => c.startChar)).toEqual(epubExpected);
  });
});

describe("findTitleLine: only the title or its beginning completes a lone number (#790)", () => {
  it("passes over a numbered list item whose line goes on past the title", () => {
    const text = "2.\n\nMoorings hold boats.\n\n2 Moorings\n";
    const at = text.indexOf("2 Moorings");
    expect(find(text, "2 Moorings")).toEqual({ start: at, last: at });
  });

  it("takes one line for a title that is only a number", () => {
    const text = "Running header\n1\n\nGetting started\n";
    const at = text.indexOf("1\n");
    expect(find(text, "1")).toEqual({ start: at, last: at });
  });
});

describe("bookSections: an unfound heading after a split one (#790)", () => {
  // as in a real Book (#790): 2.3.1's number sits inside a table, far from its title
  const page = "Running text.\n\n2.3\n\nAround the quay\nIntro.\n\n2.3.1\n\nDuty\n\nRopes and pulleys\n";
  const text = `${PAGE_1}\f${page}`;
  const outline: OutlineEntry[] = [
    { title: "2.3 Around the quay", page: 2, level: 1 },
    { title: "2.3.1 Ropes and pulleys", page: 2, level: 2 },
    { title: "2.3.1.1 Replies", page: 2, level: 3 },
  ];

  it("keeps it, at the split heading's start", () => {
    const at = text.indexOf("2.3\n");
    expect(bookSections(text, { outline }).sections.map((s) => s.charStart)).toEqual([at, at, at]);
  });
});

describe("findTitleLine: line shapes around a split heading (#790)", () => {
  it("takes one line when the number is the last line or a line of punctuation follows", () => {
    const only = { start: 0, last: 0 };
    expect([find("10.2.1\n", "10.2.1 Upkeep"), find("10.2.1\n•\nOther\n", "10.2.1 Upkeep")]).toEqual([only, only]);
  });

  it("joins the first line of a title that wraps", () => {
    const text = "1.2\n\nAnchor drills in\nrough water\n";
    expect(find(text, "1.2 Anchor drills in rough water")).toEqual({ start: 0, last: text.indexOf("Anchor") });
  });

  it("ignores spaces around the number and before the title", () => {
    const text = "  1.2  \n\n  Anchor drills\n";
    expect(find(text, "  1.2 Anchor drills")).toEqual({ start: 0, last: text.indexOf("  Anchor") });
  });

  it("places a title whose number is not set apart as before", () => {
    expect(find("10.2.1\n", "10.2.1—Upkeep")).toEqual({ start: 0, last: 0 });
  });

  it("keeps the one-line rules: six letters of a title, or a line that goes on past it", () => {
    const at = { start: 0, last: 0 };
    expect([find("Anchor\n", "Anchor chains"), find("Anchor drills 35\n", "Anchor drills")]).toEqual([at, at]);
  });
});

const starts = (text: string, outline: OutlineEntry[]) =>
  bookSections(text, { outline }).sections.map((s) => s.charStart);

const entry = (title: string, page: number, level: number): OutlineEntry => ({ title, page, level });

describe("unfound headings stay placed as before (#790)", () => {
  it("drops an unfound section after a one-line heading lower on the page", () => {
    const text = `${PAGE_1}\fRunning text.\n\n2.3 Around the quay\nIntro.\n`;
    const outline = [
      entry("1.1 Harbour at dusk", 1, 1),
      entry("2.3 Around the quay", 2, 1),
      entry("2.3.1 Moorings", 2, 2),
    ];
    expect(starts(text, outline)).toEqual([0, text.indexOf("2.3 Around")]);
  });

  it("starts an unfound section at its own page, not at a split heading of an earlier one", () => {
    const text = `${PAGE_1}\f1.2\n\nAnchor drills\nProse.\n\fNothing to find here.\n`;
    const outline = [entry("1.1 Harbour at dusk", 1, 1), entry("1.2 Anchor drills", 2, 1), entry("1.3 Rumours", 3, 1)];
    expect(starts(text, outline)).toEqual([0, text.indexOf("1.2\n"), text.lastIndexOf("\f") + 1]);
  });

  it("drops a bookmark that points back past a split heading at the top of a later page", () => {
    const text = `${PAGE_1}\fProse.\n\f1.2\n\nAnchor drills\nProse.\n`;
    const outline = [entry("1.1 Harbour at dusk", 1, 1), entry("1.2 Anchor drills", 3, 1), entry("9 Elsewhere", 2, 2)];
    expect(starts(text, outline)).toEqual([0, text.indexOf("1.2\n")]);
  });

  it("does not search past a one-line heading for a second chapter of the same title", () => {
    const text = "Cover\n\fMoorings\nProse.\nMoorings\n";
    const chapter: OutlineEntry = { title: "Moorings", page: 2, level: 1 };
    expect(outlineChapters(text, [chapter, chapter])).toBeNull();
  });
});

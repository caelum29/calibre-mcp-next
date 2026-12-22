// #790: pdftotext can write a heading as the section number, an empty line, then the title.
// The section starts at the number's line, not at the top of the PDF page.

import { describe, expect, it } from "vitest";
import { epubTocChapters, type EpubToc } from "../../../src/domain/outline/epub-toc.js";
import { findTitleLine, outlineChapters, type OutlineEntry } from "../../../src/domain/outline/pdf-outline.js";
import { bookSections, sectionPathAt } from "../../../src/domain/outline/structure/sections.js";

const find = (text: string, title: string) => findTitleLine(text, { start: 0, end: text.length }, title);

describe("findTitleLine: the number and the title on two lines (#790)", () => {
  it("starts at the number's line and ends at the title's line", () => {
    const text = "Prose.\n\n1.2\n\nKafka usage\nMore prose.\n";
    expect(find(text, "1.2 Kafka usage")).toEqual({ start: text.indexOf("1.2"), last: text.indexOf("Kafka") });
  });

  it("does not join a page number with a running header that has its own number", () => {
    expect(find("1\n2 Kafka usage and more\n", "1.2 Kafka usage")).toBeNull();
  });

  it("does not take a longer section number's line for a shorter one", () => {
    expect(find("10.2.1\nAnother heading\n", "10.2.10 Retention")).toBeNull();
  });
});

// page 1 opens 1.1; on page 2 the end of 1.1 sits above 1.2 and 1.2.1, both split
const PAGE_1 = "1.1 Why a new system\nThe opening prose of the section.\n";
const PAGE_2 =
  "The end of section 1.1 reads on here.\n\n1.2\n\nKafka usage\nProse about usage.\n\n" +
  "1.2.1\n\nKafka for the developer\nProse for developers.\n";
const PDF = `${PAGE_1}\f${PAGE_2}`;
const page2 = PDF.indexOf("\f") + 1;

const OUTLINE: OutlineEntry[] = [
  { title: "1.1 Why a new system", page: 1, level: 1 },
  { title: "1.2 Kafka usage", page: 2, level: 1 },
  { title: "1.2.1 Kafka for the developer", page: 2, level: 2 },
];

describe("bookSections: split headings on one page (#790)", () => {
  it("starts each section at its own number line", () => {
    const starts = bookSections(PDF, { outline: OUTLINE }).sections.map((s) => s.charStart);
    expect(starts).toEqual([0, PDF.indexOf("1.2\n"), PDF.indexOf("1.2.1\n")]);
  });

  it("names the text above the heading after the section before it", () => {
    const { sections } = bookSections(PDF, { outline: OUTLINE });
    expect(sectionPathAt(sections, page2).map((s) => s.title)).toEqual(["1.1 Why a new system"]);
  });

  it("does not move a section to a lone number that is not its own", () => {
    const text = `${PAGE_1}\f12\n\nKafka usage\nProse under a running header.\n`;
    const { sections } = bookSections(text, { outline: OUTLINE.slice(0, 2) });
    expect(sections[1]?.charStart).toBe(text.indexOf("12\n"));
  });
});

// the child's title begins with the parent's title line, so only skipping that line tells them apart
const PARENT_AND_CHILD = "2\n\nProducers\nProse.\n\nProducers in detail\nMore prose.\n";
const childLine = (text: string) => text.indexOf("Producers in detail");

describe("a split heading takes both of its lines (#790)", () => {
  const entries: OutlineEntry[] = [
    { title: "2 Producers", page: 2, level: 1 },
    { title: "Producers in detail", page: 2, level: 1 },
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
      { title: "2 Producers", href: "ch2.xhtml", fragment: "c2", level: 1 },
      { title: "Producers in detail", href: "ch2.xhtml", fragment: "detail", level: 1 },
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
    const text = "2.\n\nProducers send records.\n\n2 Producers\n";
    const at = text.indexOf("2 Producers");
    expect(find(text, "2 Producers")).toEqual({ start: at, last: at });
  });

  it("takes one line for a title that is only a number", () => {
    const text = "Running header\n1\n\nGetting started\n";
    const at = text.indexOf("1\n");
    expect(find(text, "1")).toEqual({ start: at, last: at });
  });
});

describe("bookSections: an unfound heading after a split one (#790)", () => {
  // as in Kafka in Action: 2.3.1's number sits inside a table, far from its title
  const page = "Running text.\n\n2.3\n\nTour of Kafka\nIntro.\n\n2.3.1\n\nRole\n\nProducers and consumers\n";
  const text = `${PAGE_1}\f${page}`;
  const outline: OutlineEntry[] = [
    { title: "2.3 Tour of Kafka", page: 2, level: 1 },
    { title: "2.3.1 Producers and consumers", page: 2, level: 2 },
    { title: "2.3.1.1 Acknowledgements", page: 2, level: 3 },
  ];

  it("keeps it, at the split heading's start", () => {
    const at = text.indexOf("2.3\n");
    expect(bookSections(text, { outline }).sections.map((s) => s.charStart)).toEqual([at, at, at]);
  });
});

describe("findTitleLine: line shapes around a split heading (#790)", () => {
  it("takes one line when the number is the last line or a line of punctuation follows", () => {
    const only = { start: 0, last: 0 };
    expect([find("10.2.1\n", "10.2.1 Retention"), find("10.2.1\n•\nOther\n", "10.2.1 Retention")]).toEqual([
      only,
      only,
    ]);
  });

  it("joins the first line of a title that wraps", () => {
    const text = "1.2\n\nKafka usage in\nmodern systems\n";
    expect(find(text, "1.2 Kafka usage in modern systems")).toEqual({ start: 0, last: text.indexOf("Kafka") });
  });

  it("ignores spaces around the number and before the title", () => {
    const text = "  1.2  \n\n  Kafka usage\n";
    expect(find(text, "  1.2 Kafka usage")).toEqual({ start: 0, last: text.indexOf("  Kafka") });
  });

  it("places a title whose number is not set apart as before", () => {
    expect(find("10.2.1\n", "10.2.1—Retention")).toEqual({ start: 0, last: 0 });
  });

  it("keeps the one-line rules: six letters of a title, or a line that goes on past it", () => {
    const at = { start: 0, last: 0 };
    expect([find("Stream\n", "Stream processing"), find("Kafka usage 35\n", "Kafka usage")]).toEqual([at, at]);
  });
});

const starts = (text: string, outline: OutlineEntry[]) =>
  bookSections(text, { outline }).sections.map((s) => s.charStart);

const entry = (title: string, page: number, level: number): OutlineEntry => ({ title, page, level });

describe("unfound headings stay placed as before (#790)", () => {
  it("drops an unfound section after a one-line heading lower on the page", () => {
    const text = `${PAGE_1}\fRunning text.\n\n2.3 Tour of Kafka\nIntro.\n`;
    const outline = [
      entry("1.1 Why a new system", 1, 1),
      entry("2.3 Tour of Kafka", 2, 1),
      entry("2.3.1 Producers", 2, 2),
    ];
    expect(starts(text, outline)).toEqual([0, text.indexOf("2.3 Tour")]);
  });

  it("starts an unfound section at its own page, not at a split heading of an earlier one", () => {
    const text = `${PAGE_1}\f1.2\n\nKafka usage\nProse.\n\fNothing to find here.\n`;
    const outline = [entry("1.1 Why a new system", 1, 1), entry("1.2 Kafka usage", 2, 1), entry("1.3 Myths", 3, 1)];
    expect(starts(text, outline)).toEqual([0, text.indexOf("1.2\n"), text.lastIndexOf("\f") + 1]);
  });

  it("drops a bookmark that points back past a split heading at the top of a later page", () => {
    const text = `${PAGE_1}\fProse.\n\f1.2\n\nKafka usage\nProse.\n`;
    const outline = [entry("1.1 Why a new system", 1, 1), entry("1.2 Kafka usage", 3, 1), entry("9 Elsewhere", 2, 2)];
    expect(starts(text, outline)).toEqual([0, text.indexOf("1.2\n")]);
  });

  it("does not search past a one-line heading for a second chapter of the same title", () => {
    const text = "Cover\n\fProducers\nProse.\nProducers\n";
    const chapter: OutlineEntry = { title: "Producers", page: 2, level: 1 };
    expect(outlineChapters(text, [chapter, chapter])).toBeNull();
  });
});

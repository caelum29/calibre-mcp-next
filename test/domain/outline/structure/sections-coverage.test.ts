// Characterization of sections.ts edge branches: outline/TOC placement filters, title
// cleaning and ordering drops. Pins current behaviour.
import { describe, expect, it } from "vitest";
import type { TocEntry } from "../../../../src/domain/outline/epub-toc.js";
import { sectionPathAt } from "../../../../src/domain/outline/place.js";
import { bookSections } from "../../../../src/domain/outline/structure/sections.js";

const PDF = "Intro page\f# One\nbody\fTwo\nbody\fThree\nbody";
const TEXT = "# One\nalpha\n# Two\nbeta\n# Three\ngamma\n";
const ANCHORS = [
  { href: "a.xhtml", start: 0 },
  { href: "b.xhtml", start: 16 },
  { href: "c.xhtml", start: 24 },
];

function outline(title: string, page: number | null, level = 1) {
  return { title, page, level };
}

function tocEntry(title: string, href: string, level = 1): TocEntry {
  return { title, level, href };
}

describe("bookSections from a PDF outline", () => {
  it("drops unresolved, zero-page, past-the-end and too-deep entries", () => {
    const entries = [
      outline("One", 2),
      outline("Skip", null),
      outline("Zero", 0),
      outline("Far", 99),
      outline("Deep", 2, 5),
      outline("Two", 3),
      outline("Three", 4),
    ];
    const result = bookSections(PDF, { outline: entries });
    expect(result.sections.map((s) => [s.title, s.charStart, s.charEnd])).toEqual([
      ["One", 11, 22],
      ["Two", 22, 31],
      ["Three", 31, 41],
    ]);
    expect(result.source).toBe("pdf-outline");
  });
  it("finds no sections when the text has no page breaks and no headings", () => {
    const entries = [outline("A", 1), outline("B", 1)];
    expect(bookSections("no breaks", { outline: entries })).toEqual({
      source: null,
      sections: [],
    });
  });
  it("cleans titles, truncates long ones and drops blank or out-of-order entries", () => {
    const entries = [
      outline("## One  \n heading", 2),
      outline("L".repeat(250), 3),
      outline("", 4),
      outline("Same", 4, 2),
      outline("Back", 1),
    ];
    const { sections } = bookSections(PDF, { outline: entries });
    expect(sections).toEqual([
      { title: "One heading", level: 1, charStart: 11, charEnd: 22, parent: null },
      { title: "L".repeat(200), level: 1, charStart: 22, charEnd: 41, parent: null },
      { title: "Same", level: 2, charStart: 31, charEnd: 41, parent: 1 },
    ]);
  });
});

describe("bookSections from an EPUB TOC", () => {
  it("skips unanchored and too-deep entries and snaps fragment entries", () => {
    const entries: TocEntry[] = [
      tocEntry("One", "a.xhtml"),
      tocEntry("Gone", "z.xhtml"),
      tocEntry("Deep", "a.xhtml", 5),
      { title: "Two", level: 1, href: "b.xhtml", fragment: "f" },
      { title: "Sub", level: 2, href: "b.xhtml", fragment: "g" },
      { title: "Three", level: 1, href: "c.xhtml", fragment: "h" },
    ];
    const result = bookSections(TEXT, { epubToc: { anchors: ANCHORS, entries } });
    expect(result.source).toBe("epub-toc");
    expect(result.sections.map((s) => [s.title, s.level, s.charStart, s.charEnd, s.parent])).toEqual([
      ["One", 1, 0, 16, null],
      ["Two", 1, 16, 24, null],
      ["Sub", 2, 16, 24, 1],
      ["Three", 1, 24, 37, null],
    ]);
  });
  it("falls back to the doc start when a second fragment finds no later title line", () => {
    const entries: TocEntry[] = [
      { title: "One", level: 1, href: "a.xhtml", fragment: "x" },
      { title: "One again", level: 1, href: "a.xhtml", fragment: "y" },
      tocEntry("Two", "b.xhtml"),
    ];
    const result = bookSections(TEXT, { epubToc: { anchors: ANCHORS, entries } });
    expect(result.sections.map((s) => [s.title, s.charStart, s.charEnd])).toEqual([
      ["One", 0, 16],
      ["Two", 16, 37],
    ]);
  });
  it("uses the chapter detectors when the TOC places only one entry", () => {
    const toc = { anchors: ANCHORS, entries: [tocEntry("One", "a.xhtml")] };
    expect(bookSections(TEXT, { epubToc: toc }).source).toBe("chapters");
  });
});

describe("sectionPathAt", () => {
  it("returns the ancestor chain of the deepest span", () => {
    const spans = [
      { charStart: 0, charEnd: 10, parent: null },
      { charStart: 2, charEnd: 5, parent: 0 },
      { charStart: 5, charEnd: 10, parent: 0 },
    ];
    expect(sectionPathAt(spans, 3)).toEqual([spans[0], spans[1]]);
  });
  it("returns an empty path for no spans", () => {
    expect(sectionPathAt([], 3)).toEqual([]);
  });
});

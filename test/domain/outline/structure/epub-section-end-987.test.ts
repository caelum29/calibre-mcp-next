// An EPUB section ends where the reader sees the next one begin (#987): also at a heading of its level
// or higher that the table of contents leaves out.
import { describe, expect, it } from "vitest";
import { buildOutline } from "../../../../src/domain/outline/book-outline.js";
import type { EpubToc } from "../../../../src/domain/outline/epub-toc.js";
import { bookPlaces, placeAt } from "../../../../src/domain/outline/place.js";

const PROSE = "The keeper counted the ships that passed in the night.\n".repeat(20);

/** A heading line with its prose under it. */
const part = (heading: string): string => `${heading}\n\n${PROSE}\n`;

/** A spine document and the table of contents entry that names it: its title and level. */
type Doc = { entry: string; level?: number; body: string };

/** The Book text of `docs` and the table of contents with one entry at the start of each. */
function epub(docs: readonly Doc[]): { text: string; epubToc: EpubToc } {
  const starts = docs.map((_, i) => docs.slice(0, i).reduce((n, doc) => n + doc.body.length, 0));
  return {
    text: docs.map((doc) => doc.body).join(""),
    epubToc: {
      anchors: starts.map((start, i) => ({ href: `d${i}.xhtml`, start })),
      entries: docs.map((doc, i) => ({ title: doc.entry, level: doc.level ?? 1, href: `d${i}.xhtml` })),
    },
  };
}

/** Each section's end, by its title. */
function ends(book: ReturnType<typeof epub>): Record<string, number> {
  const { sections } = buildOutline(book.text, { epubToc: book.epubToc }, "ebook-convert");
  return Object.fromEntries(sections.map((s) => [s.title, s.charEnd]));
}

const NEXT: Doc = { entry: "Beta", body: part("## Beta") };

describe("the end of an EPUB section (#987)", () => {
  it("ends at a heading of the same level that is no entry", () => {
    const book = epub([{ entry: "Alpha", body: part("## Alpha") + part("## Summary") }, NEXT]);
    expect(ends(book)).toEqual({ Alpha: book.text.indexOf("## Summary"), Beta: book.text.length });
  });

  it("ends at a heading of a higher level that is no entry", () => {
    const book = epub([{ entry: "Alpha", body: part("### Alpha") + part("## Interlude") }, NEXT]);
    expect(ends(book).Alpha).toBe(book.text.indexOf("## Interlude"));
  });

  it("goes past a heading of a lower level", () => {
    const book = epub([{ entry: "Alpha", body: part("## Alpha") + part("### A detail") }, NEXT]);
    expect(ends(book).Alpha).toBe(book.text.indexOf("## Beta"));
  });

  it("goes past its own heading split over two lines", () => {
    const book = epub([{ entry: "Alpha", body: `## 1\n\n${part("## Alpha")}` }, NEXT]);
    expect(ends(book).Alpha).toBe(book.text.indexOf("## Beta"));
  });

  it("goes past its own heading that stands below the start of its document", () => {
    const opening = `${part("### Introduction by Iris Moor")}${part("## Introduction")}`;
    const book = epub([{ entry: "Introduction", body: opening }, NEXT]);
    expect(ends(book).Introduction).toBe(book.text.indexOf("## Beta"));
  });

  it("stays as it was when no heading of its own shows its level", () => {
    const book = epub([{ entry: "Alpha", body: PROSE + part("## Summary") }, NEXT]);
    expect(ends(book).Alpha).toBe(book.text.indexOf("## Beta"));
  });

  it("goes past the heading of an entry under it", () => {
    const book = epub([
      { entry: "Alpha", body: part("# Alpha") },
      { entry: "Oil", level: 2, body: part("# Oil") },
      NEXT,
    ]);
    expect(ends(book).Alpha).toBe(book.text.indexOf("## Beta"));
  });

  it("does not end before an entry under it", () => {
    const book = epub([
      { entry: "Alpha", body: part("# Alpha") + part("# Interlude") },
      { entry: "Oil", level: 2, body: part("## Oil") },
      NEXT,
    ]);
    expect(ends(book).Alpha).toBe(book.text.indexOf("## Beta"));
  });

  it("does not end while an entry under it goes on", () => {
    const book = epub([
      { entry: "Alpha", body: part("## Alpha") },
      { entry: "Oil", level: 2, body: part("# Oil") + part("## Summary") },
      NEXT,
    ]);
    const end = book.text.indexOf("## Beta");
    expect(ends(book)).toMatchObject({ Alpha: end, Oil: end });
  });

  it("gives the Place after the unlisted heading to the section above", () => {
    const book = epub([
      { entry: "Alpha", body: part("# Alpha") },
      { entry: "Oil", level: 2, body: part("## Oil") + part("## Summary") },
      NEXT,
    ]);
    const places = bookPlaces({ format: "epub", text: book.text, outlineSources: { epubToc: book.epubToc } });
    expect(placeAt(places, book.text.indexOf("## Summary")).section?.label).toEqual(["Alpha"]);
  });

  it.each([
    ["Routing basics", "### Routing basics", "# Routing"],
    ["Unit testing", "## Unit testing", "## Testing"],
    ["Chapter summary", "## Chapter summary", "## Summary"],
  ])("does not take a heading that says only part of %s for its own", (entry, own, unlisted) => {
    const book = epub([{ entry, body: part(own) + part(unlisted) }, NEXT]);
    expect(ends(book)[entry]).toBe(book.text.indexOf(`\n${unlisted}\n`) + 1);
  });

  it("finds its own heading below its start when either of the two leads with a number", () => {
    const book = epub([{ entry: "1. Types", body: PROSE + part("## Types") + part("## Unlisted") }, NEXT]);
    expect(ends(book)["1. Types"]).toBe(book.text.indexOf("## Unlisted"));
  });

  it("takes the level of its heading also where its document was found after it", () => {
    const first = part("## Preface") + part("# Routing");
    const found = part("## Basics") + part("## Advanced");
    const book = epub([{ entry: "Preface", body: first }, { entry: "Routing", body: found }, NEXT]);
    expect(ends(book)).toMatchObject({
      Preface: book.text.indexOf("# Routing"),
      Routing: book.text.indexOf("## Beta"),
    });
  });

  it.each([
    ["Chapter 2. Testing", part("## Chapter 2. Testing"), "## Testing"],
    ["Vi basics", part("## Vi basics"), "## Basics"],
    ["Testing", part("## Testing in Go") + part("### Tables") + part("### Testing"), "## Unlisted"],
  ])("ends %s at the next heading of its level, not at one that repeats words of its title", (entry, body, next) => {
    const book = epub([{ entry, body: body + part(next) }, NEXT]);
    expect(ends(book)[entry]).toBe(book.text.indexOf(`\n${next}\n`) + 1);
  });

  it("does not take the level of a heading above its start that is deeper than its own opening", () => {
    const first = part("## Preface") + part("#### Wicks");
    const found = part("## All about wicks") + part("### Cotton");
    const book = epub([{ entry: "Preface", body: first }, { entry: "Wicks", body: found }, NEXT]);
    expect(ends(book).Wicks).toBe(book.text.indexOf("## Beta"));
  });

  it("takes no level from a heading above its start that does not say its title", () => {
    const first = part("## Preface") + part("# Afterthought");
    const found = part("## All about wicks") + part("## Summary");
    const book = epub([{ entry: "Preface", body: first }, { entry: "Wicks", body: found }, NEXT]);
    expect(ends(book).Wicks).toBe(book.text.indexOf("## Summary"));
  });

  it("does not end the second part before an entry under it", () => {
    const book = epub([
      { entry: "Alpha", body: part("# Alpha") },
      { entry: "Beta two", body: part("# Beta two") + part("# Interlude") },
      { entry: "Oil", level: 2, body: part("## Oil") },
      NEXT,
    ]);
    expect(ends(book)["Beta two"]).toBe(book.text.indexOf("## Beta\n"));
  });

  it("takes the level of the opening heading of the first of two entries at one start", () => {
    const body = `# Part one\n\n${part("## Alpha")}${part("## Summary")}`;
    const book = epub([{ entry: "Part one", body }, NEXT]);
    const toc = { ...book.epubToc, entries: [...book.epubToc.entries] };
    toc.entries.splice(1, 0, { title: "Alpha", level: 2, href: "d0.xhtml" });
    expect(ends({ text: book.text, epubToc: toc })).toMatchObject({
      "Part one": book.text.indexOf("## Beta"),
      Alpha: book.text.indexOf("## Summary"),
    });
  });

  it("does not end between two entries under it", () => {
    const book = epub([
      { entry: "Alpha", body: part("# Alpha") },
      { entry: "Oil", level: 2, body: part("## Oil") + part("# Interlude") },
      { entry: "Fog", level: 2, body: part("## Fog") },
      NEXT,
    ]);
    expect(ends(book).Alpha).toBe(book.text.indexOf("## Beta"));
  });

  it("does not take a heading inside a later entry for its own, though it says its title", () => {
    const book = epub([
      { entry: "Alpha", body: part("## Opening") },
      { entry: "Beta", body: part("## Beta") + part("## Alpha") },
    ]);
    expect(ends(book).Beta).toBe(book.text.indexOf("## Alpha"));
  });

  it("looks for a heading above its start no further than the entry before it", () => {
    const first = part("## Preface") + part("# Wicks");
    const found = part("## All about wicks") + part("## Summary");
    const docs = [
      { entry: "Preface", body: first },
      { entry: "Middle", body: part("## Middle") },
      { entry: "Wicks", body: found },
      NEXT,
    ];
    const book = epub(docs);
    expect(ends(book).Wicks).toBe(book.text.indexOf("## Summary"));
  });

  it("takes no level from above its start when a heading below it says its title", () => {
    const first = part("## Preface") + part("# Wicks");
    const found = part("### Opening") + part("### Wicks") + part("## Summary");
    const book = epub([{ entry: "Preface", body: first }, { entry: "Wicks", body: found }, NEXT]);
    expect(ends(book).Wicks).toBe(book.text.indexOf("## Summary"));
  });

  it.each([
    "## CHAPTER 1",
    "## 1",
    "## IV",
    "## Part II",
    "## CHAPTER ONE",
    "## Appendix A",
    "## CHAPTER TWENTY-ONE",
    "## Глава двадцать первая",
    "## Розділ п'ятдесят другий",
    "## Розділ девʼяносто перший",
    "## Розділ п'ятий",
    "## Розділ п’ятий",
    "## Розділ двадцять дев'ятий",
    "## Розділ двадцять дев’ятий",
  ])("keeps its end when all it opens with is %s and its title stands in other words", (number) => {
    const body = `${part(number)}${part("## Routing")}`;
    const book = epub([{ entry: "Routing in depth", body }, NEXT]);
    expect(ends(book)["Routing in depth"]).toBe(book.text.indexOf("## Beta"));
  });

  it("takes the level of a heading that has a letter and a title, also when the title starts with я", () => {
    const book = epub([{ entry: "Сад", body: part("## Додаток П. Яблука") + part("## Summary") }, NEXT]);
    expect(ends(book).Сад).toBe(book.text.indexOf("## Summary"));
  });

  it("does not cut an entry under it at a heading lower than that entry's own", () => {
    const book = epub([
      { entry: "Alpha", body: part("## Alpha") },
      { entry: "Oil", level: 2, body: part("# Oil") + part("## A detail") },
      NEXT,
    ]);
    const end = book.text.indexOf("## Beta");
    expect(ends(book)).toMatchObject({ Alpha: end, Oil: end });
  });

  it("ends where the last entry under it ended, at a heading of its level", () => {
    const book = epub([
      { entry: "Alpha", body: part("## Alpha") },
      { entry: "Oil", level: 2, body: part("### Oil") + part("## Summary") },
      NEXT,
    ]);
    const end = book.text.indexOf("## Summary");
    expect(ends(book)).toMatchObject({ Alpha: end, Oil: end });
  });

  it("does not end the section above before a chapter that only counts has ended", () => {
    const book = epub([
      { entry: "Alpha", body: part("# Alpha") },
      { entry: "Routing in depth", level: 2, body: part("# CHAPTER 1") + part("# Routing") },
      NEXT,
    ]);
    const end = book.text.indexOf("## Beta");
    expect(ends(book)).toMatchObject({ Alpha: end, "Routing in depth": end });
  });

  it("takes the level of its opening headings when one of them is more than a number", () => {
    const body = `## CHAPTER 1\n\n${part("## Routing")}${part("## Summary")}`;
    const book = epub([{ entry: "Routing in depth", body }, NEXT]);
    expect(ends(book)["Routing in depth"]).toBe(book.text.indexOf("## Summary"));
  });

  it("does not end before an entry under it that has no heading of its own", () => {
    const book = epub([
      { entry: "Alpha", body: part("# Alpha") + part("# Interlude") },
      { entry: "Oil", level: 2, body: PROSE },
      NEXT,
    ]);
    expect(ends(book).Alpha).toBe(book.text.indexOf("## Beta"));
  });

  it("keeps the end of an entry under it that has no heading of its own", () => {
    const book = epub([
      { entry: "Alpha", body: part("# Alpha") },
      { entry: "Oil", level: 2, body: PROSE + part("# Interlude") },
      NEXT,
    ]);
    const end = book.text.indexOf("## Beta");
    expect(ends(book)).toMatchObject({ Alpha: end, Oil: end });
  });

  it("does not cut a chapter at its own heading that words its title differently", () => {
    const chapter = PROSE + part("# The Sea: How We Sailed");
    const book = epub([
      { entry: "Part One", body: part("# Part One") },
      { entry: "Chapter 1: The Sea", level: 2, body: chapter },
      NEXT,
    ]);
    const end = book.text.indexOf("## Beta");
    expect(ends(book)).toMatchObject({ "Part One": end, "Chapter 1: The Sea": end });
  });

  it("does not end before the heading that says its title", () => {
    const opening = `${part("## CHAPTER 1")}${part("## In this chapter")}`;
    const body = `${opening}${part("## Routing")}${part("## Summary")}`;
    const book = epub([{ entry: "Routing", body }, NEXT]);
    expect(ends(book).Routing).toBe(book.text.indexOf("## Summary"));
  });

  it("takes the higher level of a number heading and the title heading it opens with", () => {
    const body = `# 1\n\n${part("## Alpha")}${part("## Summary")}`;
    const book = epub([{ entry: "Alpha", body }, NEXT]);
    expect(ends(book).Alpha).toBe(book.text.indexOf("## Beta"));
  });

  it.each([
    "Chapter One: The Sea",
    "Appendix A: The Sea",
    "Chapter Twenty-One: The Sea",
    "Part two) The Sea",
    "Глава первая. The Sea",
    "Розділ п’ятдесят другий: The Sea",
    "Розділ п'ятий: The Sea",
    "Розділ п’ятий: The Sea",
    "Розділ двадцять дев'ятий: The Sea",
    "Розділ двадцять дев’ятий: The Sea",
  ])("finds its own heading under %s, whose number is a word or a letter", (entry) => {
    const body = `${part("### In this chapter")}${part("# The Sea")}${part("# Interlude")}`;
    const book = epub([{ entry, body }, NEXT]);
    expect(ends(book)[entry]).toBe(book.text.indexOf("# Interlude"));
  });

  it("reads a text of very many headings", () => {
    const book = epub([{ entry: "Alpha", body: "## Alpha\n".repeat(200_000) }, NEXT]);
    expect(ends(book).Alpha).toBe(book.text.indexOf("## Beta"));
  });

  it("leaves a PDF's sections as they were", () => {
    const pages = [`Alpha\n${PROSE}## Summary\n${PROSE}`, `Beta\n${PROSE}`];
    const text = pages.join("\f");
    const pdfOutline = [
      { title: "Alpha", page: 1, level: 1 },
      { title: "Beta", page: 2, level: 1 },
    ];
    const { sections } = buildOutline(text, { pdfOutline }, "pdftotext");
    expect(sections.map((s) => s.charEnd)).toEqual([text.indexOf("Beta"), text.length]);
  });
});

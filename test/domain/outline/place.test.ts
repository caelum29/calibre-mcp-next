// The Place of an offset (#971, ADR-0059): the section that holds it, with its Section label, and its PDF
// page, answered from one plain value built from a Book text and its Outline sources.
import { describe, expect, it } from "vitest";
import { bookPlaces, pageSpanAt, placeAt, type Place } from "../../../src/domain/outline/place.js";

// Four pages as pdftotext writes them, each ending in \f; page 3 nests four levels.
const TEXT = [
  "The Lighthouse\n\f",
  "Preface\nWhy this book.\n\f",
  "Part I\nChapter 1\nSection 1.1\nFirst words.\nDetail\nSmall print.\n\f",
  "Chapter 2\nLast words.\n\f",
].join("");
const at = (words: string): number => TEXT.indexOf(words);

const pdfOutline = [
  { title: "Preface", level: 1, page: 2 },
  { title: "Part I", level: 1, page: 3 },
  { title: "Chapter 1", level: 2, page: 3 },
  { title: "Section 1.1", level: 3, page: 3 },
  { title: "Detail", level: 4, page: 3 },
  { title: "Chapter 2", level: 2, page: 4 },
];
const lighthouse = () => bookPlaces({ format: "pdf", text: TEXT, outlineSources: { pdfOutline } });

const DETAIL = {
  label: ["Chapter 1", "Section 1.1", "Detail"],
  start: at("Detail"),
  end: at("Chapter 2"),
  index: 4,
};
const CHAPTER_2 = { label: ["Part I", "Chapter 2"], start: at("Chapter 2"), end: TEXT.length, index: 5 };

describe("placeAt", () => {
  it.each<{ title: string; offset: number; place: Place }>([
    {
      title: "three levels deep, every title from the outer to the inner one",
      offset: at("First words"),
      place: {
        section: {
          label: ["Part I", "Chapter 1", "Section 1.1"],
          start: at("Section 1.1"),
          end: at("Chapter 2"),
          index: 3,
        },
        pageLabel: 3,
      },
    },
    {
      title: "four levels deep, the last 3 titles",
      offset: at("Small print"),
      place: { section: DETAIL, pageLabel: 3 },
    },
    {
      title: "in Front matter, its own title",
      offset: at("Why this book"),
      place: {
        section: { label: ["Preface"], start: at("Preface"), end: at("Part I"), index: 0 },
        pageLabel: 2,
      },
    },
    { title: "before the first section, no section", offset: 0, place: { section: null, pageLabel: 1 } },
    {
      title: "on a page break, the page it ends",
      offset: at("Chapter 2") - 1,
      place: { section: DETAIL, pageLabel: 3 },
    },
    {
      title: "on the first character after a page break, the next page",
      offset: at("Chapter 2"),
      place: { section: CHAPTER_2, pageLabel: 4 },
    },
    {
      title: "on the last character, the last page and section",
      offset: TEXT.length - 1,
      place: { section: CHAPTER_2, pageLabel: 4 },
    },
  ])("answers $title", ({ offset, place }) => {
    expect(placeAt(lighthouse(), offset)).toEqual(place);
  });

  it("has a page and no section in a PDF without an Outline", () => {
    const places = bookPlaces({ format: "pdf", text: "One\fTwo two\fThree\f", outlineSources: {} });
    expect(placeAt(places, 5)).toEqual({ section: null, pageLabel: 2 });
  });

  it("has a section and no page in a PDF without page breaks", () => {
    const prose = "The keeper counted the ships that passed in the night.\n".repeat(20);
    const text = `Chapter 1\n${prose}\nChapter 2\n${prose}`;
    const places = bookPlaces({ format: "pdf", text, outlineSources: {} });
    expect(placeAt(places, text.length - 1)).toMatchObject({
      section: { start: text.indexOf("Chapter 2"), end: text.length, index: 1 },
      pageLabel: null,
    });
  });

  it("has a section and no page in an EPUB", () => {
    const text = "Title page\nChapter One\nIt began.\nChapter Two\nIt ended.\n";
    const epubToc = {
      entries: [
        { title: "Chapter One", level: 1, href: "one.xhtml" },
        { title: "Chapter Two", level: 1, href: "two.xhtml" },
      ],
      anchors: [
        { href: "one.xhtml", start: text.indexOf("Chapter One") },
        { href: "two.xhtml", start: text.indexOf("Chapter Two") },
      ],
    };
    const places = bookPlaces({ format: "epub", text, outlineSources: { epubToc } });
    expect(placeAt(places, text.indexOf("It began"))).toEqual({
      section: {
        label: ["Chapter One"],
        start: text.indexOf("Chapter One"),
        end: text.indexOf("Chapter Two"),
        index: 0,
      },
      pageLabel: null,
    });
  });
});

describe("bookPlaces' pages", () => {
  it.each([
    { title: "one page for a PDF of one page, its break at the end", format: "pdf", text: "One.\f", pageStarts: [0] },
    { title: "no page after the last break", format: "pdf", text: "One\fTwo\f", pageStarts: [0, 4] },
    { title: "a last page that has no break", format: "pdf", text: "One\fTwo", pageStarts: [0, 4] },
    { title: "unknown pages for a PDF without breaks", format: "pdf", text: "One. Two.", pageStarts: null },
    { title: "no pages for a TXT with form feeds", format: "txt", text: "One\fTwo\f", pageStarts: null },
  ])("gives $title", ({ format, text, pageStarts }) => {
    expect(bookPlaces({ format, text, outlineSources: {} }).pageStarts).toEqual(pageStarts);
  });

  it("is plain data: read back from JSON it answers the same Place", () => {
    const stored = JSON.stringify(lighthouse());
    expect(placeAt(JSON.parse(stored), at("Small print"))).toEqual({ section: DETAIL, pageLabel: 3 });
  });
});

describe("pageSpanAt", () => {
  const THREE_PAGES = "One\fTwo two\fThree\f";
  it.each([
    { title: "the first page", text: THREE_PAGES, offset: 0, span: { start: 0, end: 3 } },
    { title: "the page a break ends", text: THREE_PAGES, offset: 3, span: { start: 0, end: 3 } },
    { title: "a page from its first character", text: THREE_PAGES, offset: 4, span: { start: 4, end: 11 } },
    { title: "a page from inside it", text: THREE_PAGES, offset: 9, span: { start: 4, end: 11 } },
    { title: "the last page, which has no break", text: "One\fTwo", offset: 5, span: { start: 4, end: 7 } },
    { title: "the last page for an offset past the end", text: "One\fTwo\f", offset: 20, span: { start: 4, end: 7 } },
    { title: "an empty first page", text: "\fTwo\f", offset: 0, span: { start: 0, end: 0 } },
  ])("gives $title", ({ text, offset, span }) => {
    expect(pageSpanAt(text, offset)).toEqual(span);
  });
});

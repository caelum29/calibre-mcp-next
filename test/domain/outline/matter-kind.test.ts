// The Matter kind of each Chunk of a Book text (#986, ADR-0065): Front matter by the Outline's own end, an
// index or a bibliography by any title on the way down to the Chunk, the rest by the Chunk's words and place.
import { describe, expect, it } from "vitest";
import { MATTER_KINDS, matterKindOf, matterKinds, type PlacedChunk } from "../../../src/domain/outline/matter-kind.js";
import { bookPlaces, type BookPlaces } from "../../../src/domain/outline/place.js";

const prose = (topic: string, n: number) => `The ${topic} chapter explains one idea in plain words. `.repeat(n);

interface Bookmark {
  title: string;
  level: number;
  /** The page's text below its title. */
  body: string;
}

/** A PDF with one bookmark per page, each page led by its title, and the Place value of its Book text. */
function bookmarkedPdf(pages: readonly Bookmark[]): { text: string; places: BookPlaces } {
  const text = pages.map((p) => `${p.title}\n${p.body}\f`).join("");
  const pdfOutline = pages.map(({ title, level }, i) => ({ title, level, page: i + 1 }));
  return { text, places: bookPlaces({ format: "pdf", text, outlineSources: { pdfOutline } }) };
}

/** The Chunk of the clean Book text from `charStart` to `charEnd`. */
const chunkOf = (text: string, charStart: number, charEnd: number): PlacedChunk => ({
  charStart,
  charEnd,
  text: text.slice(charStart, charEnd),
});

/** One Chunk per page, the page break left out. */
function pageChunks(text: string): PlacedChunk[] {
  let start = 0;
  return text
    .split("\f")
    .slice(0, -1)
    .map((page) => {
      const chunk = chunkOf(text, start, start + page.length);
      start += page.length + 1;
      return chunk;
    });
}

describe("matterKinds: Front matter is the Outline's", () => {
  // 90 pages with a bookmark on each: more than one chapter per two pages.
  const TOPICS = Array.from({ length: 88 }, (_, i) => `Topic ${i + 1}`);
  const { text, places } = bookmarkedPdf([
    { title: "Cover", level: 1, body: "The Lighthouse Handbook" },
    { title: "Contents", level: 1, body: TOPICS.map((t, i) => `${t} ..... ${i + 3}`).join("\n") },
    ...TOPICS.map((title) => ({ title, level: 1, body: prose(title, 4) })),
  ]);
  const bodyStart = text.indexOf("Topic 1\nThe");

  it("holds the cover and the contents page of a PDF with a bookmark on every page", () => {
    const kinds = matterKinds(places, { totalChars: text.length, chunks: pageChunks(text) });
    expect(kinds.slice(0, 4)).toEqual(["front", "front", "body", "body"]);
    expect(kinds).toHaveLength(90);
    expect(places.sections.filter((s) => s.frontMatter).map((s) => s.title)).toEqual(["Cover", "Contents"]);
  });

  it("takes a Chunk across its end when at least half of the Chunk lies before it", () => {
    const chunks = [
      chunkOf(text, bodyStart - 100, bodyStart + 100),
      chunkOf(text, bodyStart - 99, bodyStart + 101),
      chunkOf(text, bodyStart, bodyStart + 200),
    ];
    expect(matterKinds(places, { totalChars: text.length, chunks })).toEqual(["front", "body", "body"]);
  });

  it("is claimed by no Chunk of a Book without an Outline; its legal page is other back matter", () => {
    const pages = [
      "All rights reserved. ISBN 978-1-234-56789-0\f",
      `${TOPICS.map((t, i) => `${t}, ${i + 3}`).join("\n")}\f`,
      `${prose("only", 100)}\f`,
    ];
    const flat = pages.join("");
    const flatPlaces = bookPlaces({ format: "pdf", text: flat, outlineSources: {} });
    expect(flatPlaces).toEqual({
      sections: [],
      frontMatterEnd: 0,
      pageStarts: [0, pages[0]?.length, flat.indexOf("The only")],
    });
    expect(matterKinds(flatPlaces, { totalChars: flat.length, chunks: pageChunks(flat) })).toEqual([
      "back_other",
      "body",
      "body",
    ]);
  });
});

describe("matterKinds: an index and a bibliography by any title on the way down", () => {
  // Too few lines to read as an index by their density alone.
  const ENTRIES = "abstraction, 12\nagents, 101\nattention, 289";
  const CITATIONS = [
    "Lewis, P. (2020). Retrieval for generation, pp. 9459-9474.",
    "Karpukhin, V. (2020). Dense retrieval. arXiv:2004.04906.",
    "Robertson, S. (2009). The probabilistic framework, pp. 1-20.",
    "Manning, C. (2008). Information Retrieval, pp. 1-482.",
  ].join("\n");
  const { text, places } = bookmarkedPdf([
    { title: "Lamps", level: 1, body: prose("lamp", 20) },
    { title: "References", level: 2, body: "" },
    { title: "Articles", level: 3, body: CITATIONS },
    { title: "Signals", level: 1, body: prose("signal", 20) },
    { title: "Articles on signals", level: 2, body: CITATIONS },
    { title: "Fog", level: 1, body: prose("fog", 80) },
    { title: "Storms", level: 1, body: prose("storm", 80) },
    { title: "Back matter", level: 1, body: "" },
    { title: "Glossary", level: 2, body: "" },
    { title: "Terms", level: 3, body: ENTRIES },
    { title: "Index", level: 2, body: "" },
    { title: "A", level: 3, body: ENTRIES },
  ]);
  // page i holds section i
  const kindOf = (title: string) =>
    matterKinds(places, { totalChars: text.length, chunks: pageChunks(text) })[
      places.sections.findIndex((s) => s.title === title)
    ];

  it("finds the index nested under Back matter", () => {
    expect([kindOf("A"), kindOf("Terms")]).toEqual(["back_index", "body"]);
  });

  it("finds a chapter's own references before the back of the Book", () => {
    expect([kindOf("Articles"), kindOf("Articles on signals")]).toEqual(["back_biblio", "body"]);
  });
});

describe("matterKinds: the words of a Chunk as the Index sees them, its place in the clean Book text", () => {
  // Seven index lines: one line short of an index by density. The Figure marker is the eighth.
  const ENTRIES = Array.from({ length: 7 }, (_, i) => `keyword ${"abcdefg"[i]}, ${20 + i}`).join("\n");
  const text = `${prose("only", 100)}\n${ENTRIES}`;
  const start = text.indexOf("keyword a");
  const places = bookPlaces({ format: "epub", text, outlineSources: {} });
  const kindOf = (chunk: PlacedChunk, totalChars: number) => matterKinds(places, { totalChars, chunks: [chunk] });

  it("counts a Figure marker, which the clean Book text does not have, as a line", () => {
    const clean = chunkOf(text, start, text.length);
    const marked = { ...clean, text: `[Figure 9.1: The lamp]\n${ENTRIES}` };
    expect([...kindOf(clean, text.length), ...kindOf(marked, text.length)]).toEqual(["body", "back_index"]);
  });

  it("judges how far into the Book a Chunk stands by its offset and the length of the clean Book text", () => {
    const marked = { charStart: start, charEnd: text.length, text: `[Figure 9.1: The lamp]\n${ENTRIES}` };
    expect(kindOf(marked, 2 * text.length)).toEqual(["body"]);
  });
});

// Ported from the Old server's index-book.epub-front-matter and index-book.matter-kind-605 tests.
describe("matterKinds over a whole Book", () => {
  it("gives the preface its kind by the EPUB table of contents, and by nothing else", () => {
    const preface = "This preface explains why the book exists and who should read it. ".repeat(75);
    const one = `Getting Started\n\n${"Install the toolchain and write the first program carefully. ".repeat(330)}`;
    const two = `Going Further\n\n${"Ownership rules make memory safety a compile time property. ".repeat(330)}`;
    const text = preface + one + two;
    const epubToc = {
      entries: [
        { title: "Preface", level: 1, href: "pre.xhtml" },
        { title: "Getting Started", level: 1, href: "ch1.xhtml" },
        { title: "Going Further", level: 1, href: "ch2.xhtml" },
      ],
      anchors: [
        { href: "pre.xhtml", start: 0 },
        { href: "ch1.xhtml", start: preface.length },
        { href: "ch2.xhtml", start: preface.length + one.length },
      ],
    };
    const chunks = [chunkOf(text, 0, 2000), chunkOf(text, 2000, preface.length), chunkOf(text, preface.length, 9000)];
    const kindsBy = (outlineSources: object) =>
      matterKinds(bookPlaces({ format: "epub", text, outlineSources }), { totalChars: text.length, chunks });
    expect(kindsBy({ epubToc })).toEqual(["front", "front", "body"]);
    expect(kindsBy({})).toEqual(["body", "body", "body"]);
  });

  it("gives the contents, index and copyright pages of a PDF their kinds when no bookmark names them", () => {
    const contents = Array.from({ length: 80 }, (_, i) => `Section ${i} of the book ........ ${2 + (i >> 3)}`);
    const index = Array.from({ length: 160 }, (_, i) => `term number ${i}, ${10 + i}, ${40 + i}`);
    const copyright = [
      "Copyright © 2026 Example Press. All rights reserved.",
      "ISBN 978-1-234-56789-0",
      "Printed in Romania.",
    ];
    const chapters = ["Getting Started", "Going Further", "Testing Things", "Deploying Things"];
    const pages = [
      ["Contents", ...contents],
      ...chapters.map((t) => [t, prose(t, 160)]),
      ["Index", ...index],
      copyright,
    ];
    const text = pages.map((lines) => `${lines.join("\n")}\f`).join("");
    const pdfOutline = chapters.map((title, i) => ({ title, page: i + 2, level: 1 }));
    const places = bookPlaces({ format: "pdf", text, outlineSources: { pdfOutline } });
    expect(matterKinds(places, { totalChars: text.length, chunks: pageChunks(text) })).toEqual([
      "front",
      "body",
      "body",
      "body",
      "body",
      "back_index",
      "back_other",
    ]);
  });
});

describe("MATTER_KINDS", () => {
  it("lists every kind in the order a stored code counts on, body first", () => {
    expect(MATTER_KINDS).toEqual(["body", "front", "back_index", "back_biblio", "back_other"]);
  });
});

describe("matterKindOf", () => {
  it("reads a stored kind back, and takes one it does not know for body text", () => {
    expect([...MATTER_KINDS, "glossary", null].map(matterKindOf)).toEqual([...MATTER_KINDS, "body", "body"]);
  });
});

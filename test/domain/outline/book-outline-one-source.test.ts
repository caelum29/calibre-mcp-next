// One Outline source per Outline (#127, ADR-0023): the sections and the Front matter end come from
// one placed list, so an outline the sections accept can no longer lose the Front matter end to the
// numeric detector.
import { describe, expect, it } from "vitest";
import { buildOutline } from "../../../src/domain/outline/book-outline.js";
import type { EpubToc } from "../../../src/domain/outline/epub-toc.js";
import type { OutlineEntry } from "../../../src/domain/outline/pdf-outline.js";

const prose = (w: string, n = 60) => `${w} body prose. `.repeat(n);
const CHAPTERS = ["Getting Started", "Core Concepts", "Testing", "Deployment"];
const CONTENTS = `Contents\n${CHAPTERS.map((t, i) => `Chapter ${i + 1} ${t} ${4 + 3 * i}`).join("\n")}\n`;
// Each chapter "N Title" is followed by its sections "N.1" and "N.2", one page apiece.
const BODY_TITLES = CHAPTERS.flatMap((t, i) => [`${i + 1} ${t}`, `${i + 1}.1 First part`, `${i + 1}.2 Second part`]);

/** Pages of a per-section book: Cover, Contents, Preface (with `prefaceWords` of prose), then the body. */
function pages(prefaceWords = 60): string[] {
  return [
    "Cover\n",
    CONTENTS,
    `Preface\n${prose("Preface", prefaceWords)}\n`,
    ...BODY_TITLES.map((t) => `${t}\n${prose(t)}\n`),
  ];
}
const TITLES = ["Cover", "Contents", "Preface", ...BODY_TITLES];
// A flat outline that bookmarks every section: all level 1, one entry per page.
const FLAT_OUTLINE: OutlineEntry[] = TITLES.map((title, i) => ({ title, page: i + 1, level: 1 }));

/** A Markdown section under a setext heading, with `n` sentences of prose. */
const setext = (t: string, n: number) => `${t}\n${"=".repeat(t.length)}\n${prose(t, n)}\n`;

const frontMatterTitles = (outline: ReturnType<typeof buildOutline>) =>
  outline.sections.filter((s) => s.frontMatter).map((s) => s.title);

describe("buildOutline: one source for the sections and the Front matter end (#127)", () => {
  const text = pages().join("\f");

  it("starts the body at the first chapter of a flat per-section PDF outline", () => {
    const outline = buildOutline(text, { pdfOutline: FLAT_OUTLINE });
    expect([outline.source, outline.sections.length]).toEqual(["pdf-outline", 15]);
    expect(outline.frontMatterEnd).toBe(text.indexOf("1 Getting Started\n"));
    expect(frontMatterTitles(outline)).toEqual(["Cover", "Contents", "Preface"]);
    expect(outline.sections.find((s) => s.title === "1 Getting Started")?.frontMatter).toBe(false);
  });

  it("starts the body at the first chapter's anchor of the same book as an EPUB", () => {
    const docs = pages().map((page, i) => ({ href: `ch${i}.xhtml`, page }));
    const epubText = docs.map((d) => d.page).join("\n");
    const anchors = docs.map((d, i) => ({
      href: d.href,
      start: docs.slice(0, i).reduce((n, p) => n + p.page.length + 1, 0),
    }));
    const epubToc: EpubToc = {
      anchors,
      entries: TITLES.map((title, i) => ({ title, level: 1, href: `ch${i}.xhtml` })),
    };
    const outline = buildOutline(epubText, { epubToc });
    expect(outline.source).toBe("epub-toc");
    expect(outline.frontMatterEnd).toBe(anchors[3]?.start);
    expect(frontMatterTitles(outline)).toEqual(["Cover", "Contents", "Preface"]);
  });

  it("claims no Front matter when the first chapter starts beyond the cap", () => {
    // A preface longer than 20% of the book: the first chapter there is more likely a miss.
    const long = pages(2000).join("\f");
    const outline = buildOutline(long, { pdfOutline: FLAT_OUTLINE });
    expect([outline.source, outline.frontMatterEnd, frontMatterTitles(outline)]).toEqual(["pdf-outline", 0, []]);
  });

  it("claims no Front matter when every placed entry is front matter", () => {
    const outline = buildOutline(text, { pdfOutline: FLAT_OUTLINE.slice(0, 3) });
    expect([outline.source, outline.frontMatterEnd]).toEqual(["pdf-outline", 0]);
  });

  it("starts the body at the chapter detector's first chapter, front-matter title or not", () => {
    // Setext headings: the chapter detector reads them, the heading rules of leadingFrontMatter do not.
    const md = setext("Preface", 5) + setext("Alpha", 60) + setext("Beta", 60);
    const outline = buildOutline(md, {});
    expect([outline.source, outline.frontMatterEnd]).toEqual(["chapters", 0]);
  });

  it("keeps a first chapter that starts exactly at the cap", () => {
    // Chapter 1 at a fifth of the text: the cap is inclusive.
    const head = `Foreword\n${"x".repeat(990)}\n`;
    const chapters = `Chapter 1: Alpha\n${prose("Alpha", 100)}\nChapter 2: Beta\n`;
    const book = head + chapters + "y".repeat(4 * head.length - chapters.length);
    expect(buildOutline(book, {}).frontMatterEnd).toBe(head.length);
  });

  it("claims no Front matter without sections, even where a heading rule would find a body", () => {
    // "# 1 …" is a first-chapter anchor to leadingFrontMatter, but no chapter to the detector.
    const book = `${prose("Foreword", 10)}\n# 1 Getting Started\n${prose("Start", 300)}`;
    expect(buildOutline(book, {})).toEqual({ source: null, frontMatterEnd: 0, sections: [] });
  });

  it("takes the sections and the Front matter end from one chapter-detector pass when no source places", () => {
    const line = "The keeper counted the ships that passed in the night.\n";
    const body = line.repeat(40);
    const book = `Preface\n${line.repeat(8)}Chapter 1: Alpha\n${body}Chapter 2: Beta\n${body}`;
    // One placed entry is not enough to beat the text detectors.
    const outline = buildOutline(book, { pdfOutline: [{ title: "Preface", page: 1, level: 1 }] });
    expect(outline.source).toBe("chapters");
    expect(outline.frontMatterEnd).toBe(book.indexOf("Chapter 1: Alpha"));
    expect(outline.sections[0]?.charStart).toBe(outline.frontMatterEnd);
  });
});

// Preface, then four "Book N" wrappers (level 1), each with two children (level 2) named by `child`.
const WRAPPERS = [1, 2, 3, 4];

/** One title and Outline level per spine doc or page, in document order. */
interface WrappedBook {
  docs: string[];
  levels: number[];
}

function wrappedBook(child: (book: number, i: number) => string): WrappedBook {
  const docs = ["Preface", ...WRAPPERS.flatMap((b) => [`Book ${b}`, child(b, 1), child(b, 2)])];
  return { docs, levels: docs.map((d) => (d === "Preface" || d.startsWith("Book ") ? 1 : 2)) };
}
const numbered = (b: number, i: number) => `Chapter ${2 * (b - 1) + i}`;
const unnumbered = (b: number, i: number) => `Topic ${b}${i === 1 ? "a" : "b"}`;
const docText = (d: string) => `${d}\n${prose(d, 30)}`;

/** The book as an EPUB: one spine doc per entry. */
function asEpub({ docs, levels }: WrappedBook) {
  const epubText = docs.map(docText).join("\n");
  const anchors = docs.map((d) => ({ href: `${d}.xhtml`, start: epubText.indexOf(`${d}\n`) }));
  const entries = docs.map((d, i) => ({ title: d, level: levels[i] ?? 1, href: `${d}.xhtml` }));
  return { text: epubText, epubToc: { anchors, entries } satisfies EpubToc };
}

describe("buildOutline: parts at the chapter level, as the chapter detector reads them (#127)", () => {
  it("expands EPUB wrappers whose children are numbered chapters", () => {
    const { text, epubToc } = asEpub(wrappedBook(numbered));
    expect(buildOutline(text, { epubToc }).frontMatterEnd).toBe(text.indexOf("Chapter 1\n"));
  });

  it("keeps EPUB wrappers whose children are not numbered as chapters", () => {
    const { text, epubToc } = asEpub(wrappedBook(unnumbered));
    expect(buildOutline(text, { epubToc }).frontMatterEnd).toBe(text.indexOf("Book 1\n"));
  });

  it("expands only Part titles in a PDF outline, so numbered children do not make a wrapper a part", () => {
    const { docs, levels } = wrappedBook(numbered);
    const pdf = docs.map(docText).join("\f");
    const pdfOutline = docs.map((title, i) => ({ title, page: i + 1, level: levels[i] ?? 1 }));
    expect(buildOutline(pdf, { pdfOutline }).frontMatterEnd).toBe(pdf.indexOf("Book 1\n"));
  });
});

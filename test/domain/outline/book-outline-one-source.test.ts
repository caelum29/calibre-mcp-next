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

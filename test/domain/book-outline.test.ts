// The Outline of a Book text (#22): sections from the PDF outline, else the EPUB table of contents,
// else the chapter detector, each with its character range, nesting and whether it is Front matter.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { buildOutline } from "../../src/domain/book-outline.js";
import type { OutlineEntry } from "../../src/domain/structure/pdf-outline.js";

function isOutlineEntry(value: unknown): value is OutlineEntry {
  return typeof value === "object" && value !== null && "title" in value && "page" in value && "level" in value;
}

// The real `pdftohtml -xml` outline of *AI-Powered Search* (calibre-mcp #625), 520 pages.
const parsed: unknown = JSON.parse(
  readFileSync(new URL("./structure/fixtures/book-1075-outline.json", import.meta.url), "utf8"),
);
const BOOK_1075 = Array.isArray(parsed) ? parsed.filter(isOutlineEntry) : [];
const pages = Array.from({ length: 520 }, (_, i) => `page ${i + 1} filler line\n`.repeat(60));
const PAGED_TEXT = pages.join("\f");

describe("buildOutline", () => {
  it("marks everything before chapter 1 of book 1075 as Front matter, title page included", () => {
    const outline = buildOutline(PAGED_TEXT, { outline: BOOK_1075 });
    const firstBody = outline.sections.findIndex((s) => !s.frontMatter);
    expect(outline.source).toBe("pdf-outline");
    expect(outline.sections[firstBody]?.title).toBe("1 Introducing AI-powered search");
    expect(outline.sections.slice(0, firstBody).map((s) => s.title)).toEqual([
      "AI-Powered Search",
      "brief contents",
      "contents",
      "foreword",
      "preface",
      "acknowledgments",
      "about this book",
      "about the authors",
      "about the cover illustration",
    ]);
  });

  it("gives each section a character range and its parent, nested by outline level", () => {
    const outline = buildOutline(PAGED_TEXT, { outline: BOOK_1075 });
    const chapter1 = outline.sections.findIndex((s) => s.title === "1 Introducing AI-powered search");
    const child = outline.sections[chapter1 + 1];
    expect(child?.parent).toBe(chapter1);
    expect(child?.level).toBe(2);
    expect(outline.sections.every((s) => s.charStart < s.charEnd && s.charEnd <= PAGED_TEXT.length)).toBe(true);
  });

  it("falls back to the chapter detector, which rejects a prose cross-reference", () => {
    const body = "The keeper counted the ships that passed in the night.\n".repeat(40);
    const text = `Chapter 1\n${body}Глава 2\n${body}It ends here; see Chapter 3 above.\n${body}`;
    const outline = buildOutline(text, {});
    expect(outline.source).toBe("chapters");
    expect(outline.sections.map((s) => [s.title, s.charStart])).toEqual([
      ["Chapter 1", 0],
      ["Глава 2", text.indexOf("Глава 2")],
    ]);
  });

  it("is empty, with no source, when nothing gives structure", () => {
    expect(buildOutline("Just one paragraph of text.", {})).toEqual({ source: null, frontMatterEnd: 0, sections: [] });
  });
});

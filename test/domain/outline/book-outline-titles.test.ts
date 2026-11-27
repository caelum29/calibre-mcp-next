// The Outline's titles in both channels (#147): one title per line, so line i of the fenced titles
// is section i, and a title with a line break inside cannot shift the lines after it.
import { describe, expect, it } from "vitest";
import { formatOutline, outlineTitles, type BookOutlineView } from "../../../src/domain/outline/book-outline.js";

const section = (title: string, charStart: number) => ({
  title,
  level: 1,
  charStart,
  charEnd: charStart + 10,
  parent: null,
  frontMatter: false,
});

const view: BookOutlineView & { totalSections: number } = {
  libraryId: "Shelf",
  bookId: 7,
  format: "pdf",
  totalChars: 30,
  source: "pdf-outline",
  frontMatterEnd: 0,
  sections: [section("Part\nOne", 0), section("Two\r\n\r\nand a half", 10), section("Three", 20)],
  totalSections: 3,
};
const brackets = { wrap: (text: string) => `<<\n${text}\n>>` };

describe("outlineTitles", () => {
  it("lists every title on one line, in sections order, inside the fence", () => {
    expect(outlineTitles(view, brackets)).toBe("<<\nPart One\nTwo and a half\nThree\n>>");
  });

  it("is empty, with no fence, when the Outline lists no section", () => {
    expect(outlineTitles({ ...view, sections: [] }, brackets)).toBe("");
  });
});

describe("formatOutline", () => {
  it("lists a title with a line break on one line", () => {
    const inside = formatOutline(view, brackets).split("<<\n")[1]?.split("\n>>")[0];
    expect(inside?.split("\n")).toEqual([
      "0. level 1, chars 0–10: Part One",
      "1. level 1, chars 10–20: Two and a half",
      "2. level 1, chars 20–30: Three",
    ]);
  });
});

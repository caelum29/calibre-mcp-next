// An Outline result stays inside the ADR-0010 budget (#22 review): a cap on the sections shown, on
// top of maxLevel, and a header that says how many there are in all, so a cut map never looks whole.
import { describe, expect, it } from "vitest";
import {
  MAX_OUTLINE_SECTIONS,
  formatOutline,
  limitOutline,
  type BookOutlineView,
} from "../../../src/domain/outline/book-outline.js";
import { SECTION_LEVEL_LIMIT } from "../../../src/domain/outline/section-depth.js";

/** A section from its title, level, parent and start: `[title, level, parent, at]`. */
const section = ([title, level, parent, at]: [string, number, number | null, number]) => ({
  title,
  level,
  charStart: at,
  charEnd: at + 10,
  parent,
  frontMatter: false,
});

const view: BookOutlineView = {
  libraryId: "Shelf",
  bookId: 7,
  format: "pdf",
  totalChars: 50,
  source: "pdf-outline",
  frontMatterEnd: 0,
  sections: [section(["One", 1, null, 0]), section(["One.a", 2, 0, 10]), section(["Two", 1, null, 20])],
};
const plain = { wrap: (text: string) => text };

describe("limitOutline", () => {
  it("shows at most maxSections and counts every section in totalSections", () => {
    const limited = limitOutline(view, { maxLevel: 4, maxSections: 2 });
    expect([limited.sections.map((s) => s.title), limited.totalSections]).toEqual([["One", "One.a"], 3]);
  });

  it("counts the sections maxLevel hides too", () => {
    const limited = limitOutline(view, { maxLevel: 1, maxSections: 150 });
    expect([limited.sections.map((s) => s.title), limited.totalSections]).toEqual([["One", "Two"], 3]);
  });
});

describe("formatOutline", () => {
  it("says how many of all the sections it shows, and how to see the rest", () => {
    const [header = ""] = formatOutline(limitOutline(view, { maxLevel: 1, maxSections: 150 }), plain).split("\n");
    expect(header).toBe(
      "Outline of Book 7 in Shelf (pdf, 50 characters): 2 of 3 sections from the PDF outline (pdf-outline), " +
        "down to level 1; pass a higher max_level (up to 4) for the rest. " +
        "The body starts at character 0; sections before it are marked front matter.",
    );
  });

  it("says nothing about the rest when every section is shown", () => {
    const [header = ""] = formatOutline(limitOutline(view, { maxLevel: 4, maxSections: 150 }), plain).split("\n");
    expect(header).toBe(
      "Outline of Book 7 in Shelf (pdf, 50 characters): 3 of 3 sections from the PDF outline (pdf-outline). " +
        "The body starts at character 0; sections before it are marked front matter.",
    );
  });
});

describe("the outline's limits (#385)", () => {
  it("lists levels 1 to 4, down to level 2 by default", () => {
    expect(SECTION_LEVEL_LIMIT).toEqual({ max: 4, default: 2, min: 1 });
  });

  it("shows at most 150 sections", () => {
    expect(MAX_OUTLINE_SECTIONS).toBe(150);
  });
});

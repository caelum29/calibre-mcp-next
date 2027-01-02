// What the Outline takes for code at the edges of #1048: code in a list, fences that do not close, and the
// numbered headings, which a text may indent without being code.
import { describe, expect, it } from "vitest";
import type { ConverterLabel } from "../../../src/domain/book-text/converter-label.js";
import { detectChapters } from "../../../src/domain/outline/chapters.js";
import { bookPlaces } from "../../../src/domain/outline/place.js";
import { leadingFrontMatter } from "../../../src/domain/outline/structure/front-matter.js";

const text = (...lines: string[]): string => lines.join("\n");
const titles = (book: string, converter?: ConverterLabel): string[] =>
  detectChapters(book, { converter }).chapters.map((chapter) => chapter.heading);

describe("code of an Outline read from the text", () => {
  it("is no heading in a list item, whose text ebook-convert indents by a tab", () => {
    const book = text("# One", "", "+   item", "", "\t    # install it", "", "# Two");
    expect(titles(book, "ebook-convert")).toEqual(["One", "Two"]);
  });

  it("is no heading at the top of a PDF page", () => {
    expect(titles("# One\n\f    # install it\n\f# Two", "pdftotext")).toEqual(["One", "Two"]);
  });

  it("ends at a line of the fence's character alone, not at one with text after it", () => {
    const book = text("# One", "```sh", "# install it", "```sh", "# run it", "```", "# Two");
    expect(titles(book, "raw")).toEqual(["One", "Two"]);
  });

  it("starts again after a fence that closed", () => {
    const book = text("```", "# a", "```", "# One", "~~~", "# b", "~~~", "# Two", "~~~", "# Three");
    expect(titles(book, "raw")).toEqual(["One", "Two", "Three"]);
  });

  it("does not start at a fence that only a line with text after it would close", () => {
    expect(titles(text("# One", "~~~", "# Two", "~~~ x", "# Three"), "raw")).toEqual(["One", "Two", "Three"]);
  });

  it("is no title over an underline", () => {
    expect(titles(text("# One", "", "    total", "=".repeat(20), "# Two"), "ebook-convert")).toEqual(["One", "Two"]);
  });

  it("is not opened by a run of two", () => {
    expect(titles(text("# One", "~~", "# Two", "~~", "# Three"), "raw")).toEqual(["One", "Two", "Three"]);
  });

  it("makes no heading of a scene break with a rule under it", () => {
    expect(titles(text("# One", "~~~", "=".repeat(20), "# Two"), "ebook-convert")).toEqual(["One", "Two"]);
  });
});

describe("numbered chapter headings beside code", () => {
  it("are not read from a comment in an indented block", () => {
    const book = text("# 灯", "", "    # 一、安装", "", "# 油");
    expect(detectChapters(book, { converter: "ebook-convert" }).detector).not.toBe("numeric");
  });

  it("are read from a line of prose that starts with #", () => {
    expect(titles(text("# 一、灯", "", "x", "", "# 二、油"), "ebook-convert")).toEqual(["# 一、灯", "# 二、油"]);
  });

  it.each(["raw", "ebook-convert"] as const)("are read from a line that spaces centre (%s)", (by) => {
    const book = text("               Chapter 1", "", "The lamp.", "", "               Chapter 2", "", "The oil.");
    expect(titles(book, by)).toEqual(["Chapter 1 — The lamp.", "Chapter 2 — The oil."]);
  });

  it("are read between two scene breaks of a TXT", () => {
    const book = text("Chapter 1: Lamps", "", "~~~", "", "Chapter 2: Oil", "", "~~~", "", "Chapter 3: Fog");
    expect(titles(book, "raw")).toEqual(["Chapter 1: Lamps", "Chapter 2: Oil", "Chapter 3: Fog"]);
  });
});

it("the Front matter of an ebook-convert text has no fence", () => {
  const prose = "The keeper counted the ships that passed.\n".repeat(1000);
  const book = text("# Preface", "", "~~~", "", "# Lamps", "", "~~~", "", prose);
  const end = book.indexOf("# Lamps");
  expect(leadingFrontMatter(book, "ebook-convert")).toEqual({ end, rule: "run", heading: "Lamps" });
  expect(leadingFrontMatter(book, "raw")).toEqual({ end: 0, rule: "none" });
  const places = bookPlaces({ format: "epub", text: book, outlineSources: {}, converter: "ebook-convert" });
  expect([places.frontMatterEnd, places.sections.map((section) => section.title)]).toEqual([end, ["Preface", "Lamps"]]);
});

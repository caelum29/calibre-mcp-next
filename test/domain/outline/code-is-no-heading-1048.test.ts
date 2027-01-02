// What the heading scanner of the Outline takes for code (#1048), on invented texts as each converter writes
// them: ebook-convert indents a `<pre>` by four spaces and never writes a fence; a TXT may hold one.
import { describe, expect, it } from "vitest";
import type { ConverterLabel } from "../../../src/domain/book-text/converter-label.js";
import { detectChapters } from "../../../src/domain/outline/chapters.js";
import { leadingFrontMatter } from "../../../src/domain/outline/structure/front-matter.js";

const text = (...lines: string[]): string => lines.join("\n");
const titles = (book: string, converter?: ConverterLabel): string[] =>
  detectChapters(book, { converter }).chapters.map((chapter) => chapter.heading);

const REST = ["", "# Two", "", "The oil.", "", "# Three", "", "The fog."];
const COMMENT_IN_PRE = text("# One", "", "Run it:", "", "    $ brew update", "    # install it", ...REST);
const SCENE_BREAK = text("# One", "", "Night.", "", "~~~", "", "Morning.", ...REST);
const ODD_FENCE_LINES_IN_PRE = text("# One", "", "    ```", "    lamp()", ...REST);

describe("detectChapters takes headings from prose only", () => {
  it.each(["ebook-convert", "raw", undefined] as const)("no comment in an indented block is a chapter (%s)", (by) => {
    expect(titles(COMMENT_IN_PRE, by)).toEqual(["One", "Two", "Three"]);
  });

  it.each(["ebook-convert", "ebook-convert:plain", "pdftotext", "raw", undefined] as const)(
    "a scene break hides no chapter after it (%s)",
    (by) => {
      expect(titles(SCENE_BREAK, by)).toEqual(["One", "Two", "Three"]);
    },
  );

  it.each(["ebook-convert", "raw"] as const)("an odd number of fence lines in an indented block (%s)", (by) => {
    expect(titles(ODD_FENCE_LINES_IN_PRE, by)).toEqual(["One", "Two", "Three"]);
  });

  it("two scene breaks in a text of ebook-convert hide no chapter between them", () => {
    const book = text("# One", "", "~~~", "", "# Two", "", "~~~", "", "# Three");
    expect(titles(book, "ebook-convert")).toEqual(["One", "Two", "Three"]);
  });

  it("an indented row of equals signs underlines no heading", () => {
    expect(titles(text("# One", "", "total", "    =====", ...REST), "ebook-convert")).toEqual(["One", "Two", "Three"]);
  });

  it("a closed fence in a TXT still hides the headings in it", () => {
    const book = text("# One", "", "```sh", "# install it", "```", "", "~~~", "# run it", "~~~~", ...REST);
    expect(titles(book, "raw")).toEqual(["One", "Two", "Three"]);
  });

  it("only the same character, at least as often, closes a fence in a TXT", () => {
    const closedLater = text("# One", "", "````", "```", "# install it", "~~~~", "# run it", "````", ...REST);
    expect(titles(closedLater, "raw")).toEqual(["One", "Two", "Three"]);
    const neverClosed = text("# One", "", "````", "# Lamps", "```", ...REST);
    expect(titles(neverClosed, "raw")).toEqual(["One", "Lamps", "Two", "Three"]);
  });

  it("a heading indented by a tab is list text, and by three spaces still a heading", () => {
    expect(titles(text("\t# One", "", "   # Two", "", "# Three"), "ebook-convert")).toEqual(["One", "Two", "Three"]);
  });
});

describe("leadingFrontMatter takes headings from prose only", () => {
  const prose = "The keeper counted the ships that passed.\n".repeat(1000);
  const front = (...inPreface: string[]): string =>
    text("# The Lamp", "", "Iris Moor", "", "# Preface", "", ...inPreface, "", "# Lamps", "", prose);

  it.each(["ebook-convert", "pdftotext", "raw", undefined] as const)("a scene break in the Front matter (%s)", (by) => {
    const book = front("Thanks.", "", "~~~", "", "More thanks.");
    expect(leadingFrontMatter(book, by)).toEqual({ end: book.indexOf("# Lamps"), rule: "run", heading: "Lamps" });
  });

  it("a comment in an indented block of the Front matter ends it no earlier", () => {
    const book = front("Thanks.", "", "    # install it", "    brew install lamp");
    expect(leadingFrontMatter(book, "ebook-convert")).toEqual({
      end: book.indexOf("# Lamps"),
      rule: "run",
      heading: "Lamps",
    });
  });
});

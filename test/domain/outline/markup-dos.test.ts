// A hostile nav, NCX, OPF or pdftohtml outline cannot stall the server (#22 review): the markup
// parsers run in linear time on unclosed tags, and give an empty parse, never a throw. 200 KB
// took 8 to 11 s each with the backtracking regexes; the bound here is generous. The spine
// document's body-text helper (#105) is held to the same bound.
import { describe, expect, it } from "vitest";
import { parseOpfSpine } from "../../../src/domain/outline/epub-package.js";
import { anchorSpineDocs, parseNavToc, parseNcxToc, parseOpfTocRefs } from "../../../src/domain/outline/epub-toc.js";
import { parsePdfOutlineXml } from "../../../src/domain/outline/pdf-outline.js";

const SIZE = 200_000;
const repeat = (unit: string): string => unit.repeat(Math.ceil(SIZE / unit.length));

const spineDoc = (html: string) => ({ href: "ch1.xhtml", html });

/** The call's result and how long it took, in ms. */
function timed<T>(call: () => T): [T, number] {
  const started = performance.now();
  const result = call();
  return [result, performance.now() - started];
}

describe("markup parsers on 200 KB of unclosed tags", () => {
  it.each([
    ["parseOpfSpine, <item ", () => parseOpfSpine(repeat("<item "), "OEBPS/content.opf"), []],
    ["parseOpfSpine, <itemref ", () => parseOpfSpine(repeat("<itemref "), "content.opf"), []],
    ["parseOpfTocRefs, <item ", () => parseOpfTocRefs(repeat("<item "), "OEBPS/content.opf"), {}],
    ["parsePdfOutlineXml, <item ", () => parsePdfOutlineXml(`<outline>${repeat("<item ")}`), []],
    ["parsePdfOutlineXml, <item> never closed", () => parsePdfOutlineXml(`<outline>${repeat("<item>x")}`), []],
    ["parseNavToc, <a href=x ", () => parseNavToc(`<nav epub:type="toc"><ol>${repeat("<a href=x ")}`, "nav.xhtml"), []],
    [
      "parseNavToc, <a> never closed",
      () => parseNavToc(`<nav><ol>${repeat("<a href=x>y")}</ol></nav>`, "nav.xhtml"),
      [],
    ],
    ["parseNavToc, <nav> never closed", () => parseNavToc(repeat("<nav>"), "nav.xhtml"), []],
    ["parseNcxToc, <navLabel> never closed", () => parseNcxToc(`<navMap>${repeat("<navLabel>x")}`, "toc.ncx"), []],
    // a spine document's body text, read to anchor it in the Book text (#105)
    ["anchorSpineDocs, <script ", () => anchorSpineDocs("text", [spineDoc(repeat("<script "))]), []],
    ["anchorSpineDocs, <script> never closed", () => anchorSpineDocs("text", [spineDoc(repeat("<script>"))]), []],
    ["anchorSpineDocs, <!-- ", () => anchorSpineDocs("text", [spineDoc(repeat("<!-- "))]), []],
    ["anchorSpineDocs, < ", () => anchorSpineDocs("text", [spineDoc(repeat("< "))]), []],
    ["anchorSpineDocs, <body ", () => anchorSpineDocs("text", [spineDoc(repeat("<body "))]), []],
  ] as const)("%s: finishes fast with nothing parsed", (_label, call, empty) => {
    const [result, ms] = timed<unknown>(call);
    expect([result, ms < 200]).toEqual([empty, true]);
  });
});

// Characterization of epub-toc.ts edge branches: OPF/nav/NCX parsing of malformed input,
// spine anchoring fallbacks and chapter-span degradation. Pins current behaviour.
import { describe, expect, it } from "vitest";
import {
  anchorSpineDocs,
  epubTocChapters,
  parseNavToc,
  parseNcxToc,
  parseOpfTocRefs,
  pickToc,
  type SpineAnchor,
  type TocEntry,
} from "../../../src/domain/structure/epub-toc.js";

const TEXT = "# One\nalpha\n# Two\nbeta\n# Three\ngamma\n";
const ANCHORS: SpineAnchor[] = [
  { href: "a.xhtml", start: 0 },
  { href: "b.xhtml", start: 16 },
  { href: "c.xhtml", start: 24 },
];

function entry(title: string, href: string, fragment?: string): TocEntry {
  return fragment === undefined ? { title, level: 1, href } : { title, level: 1, href, fragment };
}

describe("parseOpfTocRefs edge cases", () => {
  it("treats an id-less item as the NCX when the spine names no toc", () => {
    const opf =
      '<package><manifest><item id="a"/><item href="nav.xhtml" properties="nav"/><item href="t.ncx" media-type="application/x-dtbncx+xml"/></manifest></package>';
    // looks odd: the id-less nav item matches `undefined === undefined` and is also taken as the NCX
    expect(parseOpfTocRefs(opf, "content.opf")).toEqual({ nav: "nav.xhtml", ncx: "nav.xhtml" });
  });
  it("resolves against the OPF directory and decodes percent escapes", () => {
    const opf =
      '<package><spine toc="n"><itemref/></spine><item id="n" href="OEBPS/toc%20x.ncx"/><item href="a.xhtml" properties="nav"/><item href="b.xhtml" properties="nav"/></package>';
    expect(parseOpfTocRefs(opf, "OPS/content.opf")).toEqual({ ncx: "OPS/OEBPS/toc x.ncx", nav: "OPS/a.xhtml" });
  });
});

describe("parseNavToc edge cases", () => {
  it("falls back to the first nav when none is typed toc", () => {
    const xhtml = '<nav><ol><li><a href="a.xhtml">A</a></li></ol></nav>';
    expect(parseNavToc(xhtml, "nav.xhtml")).toEqual([{ title: "A", level: 1, href: "a.xhtml" }]);
  });
  it("prefers the toc nav and skips external, href-less and empty-title links", () => {
    const xhtml =
      '<nav epub:type="landmarks"><ol><li><a href="a.xhtml">A</a></li></ol></nav>' +
      '<nav epub:type="toc"><ol><li><a href="b.xhtml#x">B</a><ol><li><a href="http://x.com">Ext</a></li>' +
      '<li><a>NoHref</a></li><li><a href="c.xhtml"> </a></li></ol></li></ol></ol></ol><a href="d.xhtml">D</a></nav>';
    expect(parseNavToc(xhtml, "t/nav.xhtml")).toEqual([
      { title: "B", level: 1, href: "t/b.xhtml", fragment: "x" },
      { title: "D", level: 1, href: "t/d.xhtml" },
    ]);
  });
  it("returns nothing when there is no nav", () => {
    expect(parseNavToc("no nav", "nav.xhtml")).toEqual([]);
  });
});

describe("parseNcxToc edge cases", () => {
  it("returns nothing without a navMap", () => {
    expect(parseNcxToc("<ncx>nothing</ncx>", "toc.ncx")).toEqual([]);
  });
  it("ignores orphan labels, a second label, external and src-less targets", () => {
    const xml =
      '<navMap><navLabel><text>Orphan</text></navLabel><content src="o.xhtml"/><navPoint>' +
      "<navLabel><text>A</text></navLabel><navLabel><text>B</text></navLabel>" +
      '<content src="a.xhtml#f"/><navPoint><navLabel></navLabel><content src="http://x"/></navPoint>' +
      '<navPoint><navLabel><text>Ext</text></navLabel><content src="http://x"/></navPoint>' +
      "<navPoint><navLabel><text>NoSrc</text></navLabel><content/></navPoint></navPoint></navPoint>";
    expect(parseNcxToc(xml, "OEBPS/toc.ncx")).toEqual([{ title: "A", level: 1, href: "OEBPS/a.xhtml", fragment: "f" }]);
  });
});

describe("pickToc", () => {
  it("falls back to the NCX when the nav is empty", () => {
    expect(pickToc([], [entry("n", "a")])).toEqual([{ title: "n", level: 1, href: "a" }]);
  });
});

describe("anchorSpineDocs edge cases", () => {
  it("skips tiny docs and unfound docs, and handles a doc without a body tag", () => {
    const text = "Alpha beta gamma delta epsilon zeta eta theta iota kappa\nlambda";
    const docs = [
      { href: "a", html: "<p>Alpha beta gamma delta epsilon zeta eta</p>" },
      { href: "b", html: "short" },
      { href: "c", html: "<body>Alpha beta gamma delta epsilon zeta eta</body>" },
    ];
    expect(anchorSpineDocs(text, docs)).toEqual([{ href: "a", start: 0 }]);
  });
  it("anchors the same text only once", () => {
    const text = "Alpha beta gamma delta epsilon zeta eta theta iota kappa lambda mu";
    const html = "Alpha beta gamma delta epsilon zeta eta theta";
    expect(
      anchorSpineDocs(text, [
        { href: "a", html },
        { href: "b", html },
      ]),
    ).toEqual([{ href: "a", start: 0 }]);
  });
});

describe("epubTocChapters edge cases", () => {
  it("returns null with fewer than two anchors", () => {
    expect(epubTocChapters(TEXT, { anchors: ANCHORS.slice(0, 1), entries: [entry("One", "a.xhtml")] })).toBeNull();
  });
  it("returns null when only one entry resolves to an anchored doc", () => {
    const toc = { anchors: ANCHORS, entries: [entry("One", "a.xhtml"), entry("Gone", "zz.xhtml")] };
    expect(epubTocChapters(TEXT, toc)).toBeNull();
  });
  it("skips an entry whose doc was never anchored", () => {
    const toc = {
      anchors: ANCHORS,
      entries: [entry("One", "a.xhtml"), entry("Two", "b.xhtml"), entry("Gone", "zz.xhtml"), entry("Three", "c.xhtml")],
    };
    expect(epubTocChapters(TEXT, toc)).toEqual([
      { n: 1, heading: "One", startChar: 0, endChar: 16 },
      { n: 2, heading: "Two", startChar: 16, endChar: 24 },
      { n: 3, heading: "Three", startChar: 24, endChar: 37 },
    ]);
  });
  it("snaps fragment entries to their title line and drops a repeat in the same doc", () => {
    const toc = {
      anchors: ANCHORS,
      entries: [
        entry("One", "a.xhtml"),
        entry("Two", "b.xhtml", "x"),
        entry("Three", "c.xhtml", "y"),
        entry("Three again", "c.xhtml", "z"),
      ],
    };
    expect(epubTocChapters(TEXT, toc)).toEqual([
      { n: 1, heading: "One", startChar: 0, endChar: 16 },
      { n: 2, heading: "Two", startChar: 16, endChar: 24 },
      { n: 3, heading: "Three", startChar: 24, endChar: 37 },
    ]);
  });
  it("drops an entry that lands on the previous entry's offset", () => {
    const toc = {
      anchors: ANCHORS,
      entries: [entry("One", "a.xhtml"), entry("Two", "b.xhtml"), entry("Dup", "b.xhtml")],
    };
    expect(epubTocChapters(TEXT, toc)).toEqual([
      { n: 1, heading: "One", startChar: 0, endChar: 16 },
      { n: 2, heading: "Two", startChar: 16, endChar: 37 },
    ]);
  });
  it("searches fragment entries past the previous chapter in the same doc", () => {
    const toc = {
      anchors: ANCHORS,
      entries: [entry("One", "a.xhtml", "f"), entry("Two", "a.xhtml", "g"), entry("Three", "c.xhtml")],
    };
    expect(epubTocChapters(TEXT, toc)).toEqual([
      { n: 1, heading: "One", startChar: 0, endChar: 24 },
      { n: 2, heading: "Three", startChar: 24, endChar: 37 },
    ]);
  });
  it("returns null when more than 150 chapters resolve", () => {
    const many = Array.from({ length: 160 }, (_, i) => ({ href: `d${i}`, start: i * 2 }));
    const toc = { anchors: many, entries: many.map((a, i) => entry(`T${i}`, a.href)) };
    expect(epubTocChapters("x\n".repeat(170), toc)).toBeNull();
  });
});

// What of its page shows a Figure that no single raster shows (#967): the band of the page above its Caption, and when
// that is the whole page. The words stand as `pdftotext -bbox` gives them.
import { describe, expect, it } from "vitest";
import { findAnchors, parseBboxPage, selectAnchor, type BboxPage } from "../../../src/domain/figures/band.js";
import { pageView } from "../../../src/domain/figures/figure-view.js";

/** A line of words from the left, 10 points high. */
const line = (text: string, top: number, left = 60) =>
  text.split(" ").map((word, i) => ({ x0: left + i * 40, y0: top, x1: left + 35 + i * 40, y1: top + 10, text: word }));
const page = (...lines: ReturnType<typeof line>[]): BboxPage => ({ width: 595, height: 842, words: lines.flat() });
const figure = (label: string, index = 0) => ({ index, page: 7, label, caption: "A boat." });
const WHOLE = { kind: "page", page: 7 };

describe("pageView", () => {
  it("is the band from the nearest Caption above down to the Figure's own", () => {
    const words = page(
      line("Figure 1. A boat.", 100),
      line("Figure 2. A pier.", 250),
      line("Figure 3. A mast.", 500),
      line("Figure 4. A rope.", 700),
    );
    const onPage = ["1", "2", "3", "4"].map(figure);
    expect(pageView(figure("3", 2), words, onPage)).toEqual({
      kind: "crop",
      page: 7,
      width: 595,
      top: 260,
      bottom: 513,
    });
  });

  it("starts at the nearest Caption above, whatever the order of the Figures", () => {
    const words = page(line("Figure 1. A boat.", 100), line("Figure 2. A pier.", 250), line("Figure 3. A mast.", 500));
    expect(pageView(figure("3", 2), words, [figure("2", 1), figure("1")])).toMatchObject({ top: 260 });
  });

  it("is a band that ends at the foot of the page under a Caption printed there", () => {
    const words = page(line("Figure 1. A boat.", 100), line("Figure 3. A mast.", 830));
    expect(pageView(figure("3", 2), words, [figure("1")])).toMatchObject({ kind: "crop", top: 110, bottom: 842 });
  });

  it("leaves out a Figure of the page whose label is not among the words", () => {
    const words = page(line("Figure 3. A mast.", 500));
    expect(pageView(figure("3"), words, [figure("3"), figure("8", 1)])).toMatchObject({ top: 0, bottom: 513 });
  });

  it.each([
    ["the words are not known", undefined],
    ["its Caption is not among the words", page(line("A page of prose.", 100))],
    ["its Caption stands too high to have it above", page(line("Figure 3. A mast.", 94))],
  ])("is the whole page when %s", (_why, words) => {
    expect(pageView(figure("3"), words, [figure("3")])).toEqual(WHOLE);
  });

  it("is a band of exactly an inch and a half", () => {
    expect(pageView(figure("3"), page(line("Figure 3. A mast.", 95)), [])).toMatchObject({ kind: "crop", bottom: 108 });
  });

  it("starts at a Caption that ends where the Figure's own line begins only when the band is high enough", () => {
    const words = page(line("Figure 1. A boat.", 490), line("Figure 2. A pier.", 500));
    expect(pageView(figure("2", 1), words, [figure("1"), figure("2", 1)])).toEqual(WHOLE);
  });
});

const top = (words: BboxPage) => selectAnchor(findAnchors(words, "3"))?.y0;

describe("the anchor of a Caption", () => {
  it("is a label alone when none has text after it", () => {
    expect(top(page(line("Figure 3.", 100), line("Figure 3.", 400)))).toBe(400);
  });

  it("is not a label whose next word stands on another line, above or below", () => {
    const caption = line("Figure 3. A mast.", 300);
    expect(top(page(caption, line("Figure 3.", 400), line("next", 410)))).toBe(300);
    expect(top(page(caption, line("Figure 3.", 400), line("before", 390)))).toBe(300);
  });

  it("is not a label with a number or a sign after it", () => {
    expect(top(page(line("Figure 3. A mast.", 300), line("Figure 3. 14", 400)))).toBe(300);
  });

  it("has all the signs after its label cut", () => {
    expect(top(page(line("Figure 3.: A mast.", 300)))).toBe(300);
  });

  it("is the lowest on the page, whatever the order of the words", () => {
    expect(top(page(line("Figure 3. A mast.", 400), line("Figure 3. shows one.", 100)))).toBe(400);
  });

  it.each(["Table 3 Masts of boats.", "рис.9 Мачта"])("is not %j, which names something else", (other) => {
    expect(top(page(line("Figure 3. A mast.", 300), line(other, 400)))).toBe(300);
  });

  it("reads the word after a fused label, not the one before", () => {
    const words = page(line("слово рис.3 42", 400), line("рис.3 Мачта", 300));
    expect(top(words)).toBe(300);
  });
});

const wordTag = (x: number, y: number) => `<word xMin="${x}" yMin="${y}" xMax="${x + 10}" yMax="${y + 10}">a</word>`;

/** The size read from a page that prints 595 by 842 and has a word at its start and one at `x`, `y`. */
function sizeWithWordAt(x: number, y: number) {
  const html = `<page width="595.0" height="842.0">${wordTag(10, 10)}${wordTag(x, y)}</page>`;
  const { width, height } = parseBboxPage(html) ?? {};
  return [width, height];
}

describe("parseBboxPage, the size of a page", () => {
  it.each([
    [
      [700, 10],
      [842, 595],
    ],
    [
      [10, 850],
      [842, 595],
    ],
    [
      [595, 10],
      [595, 842],
    ],
    [
      [10, 842],
      [595, 842],
    ],
  ] as const)("is, with a word at %j, %j: a word past the edge tells a turned page", ([x, y], size) => {
    expect(sizeWithWordAt(x, y)).toEqual(size);
  });
});

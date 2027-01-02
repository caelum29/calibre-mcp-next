// The limits of the Caption scan, the inventory and the marker placement: the last value taken and the first refused.

import { describe, expect, it } from "vitest";
import {
  joinLine,
  markCut,
  matchCaptionElement,
  matchCaptionLine,
  scanCaptions,
} from "../../../src/domain/figures/captions.js";
import {
  buildInventory,
  detectScanned,
  parsePdfImagesList,
  type RasterImage,
} from "../../../src/domain/figures/inventory.js";
import { indexedFigureCaption, injectFigureMarkers, placeFigures } from "../../../src/domain/figures/markers.js";

const raster = (change: Partial<RasterImage> = {}): RasterImage => ({
  page: 1,
  num: 0,
  type: "image",
  width: 300,
  height: 300,
  xPpi: 300,
  yPpi: 300,
  ...change,
});

/** `start` filled up to `length` characters. */
const filled = (length: number, start = "") => start.padEnd(length, "g");

/** A captioned Figure on page 1. */
const entry = (index: number, label: string, caption: string) => ({
  index,
  page: 1,
  captioned: true,
  label,
  caption,
  source: "page-render" as const,
});

/** Each marker of a PDF text as its Figure's index and its offset. */
const places = (text: string, ...entries: ReturnType<typeof entry>[]) =>
  placeFigures(text, entries, "pdf").map(({ entry: { index }, at }) => [index, at]);

/** The label and the text of each Caption in `text`. */
const scan = (text: string) => scanCaptions(text).map(({ label, text: caption }) => [label, caption]);

/** How much of a Caption of `length` characters its marker shows. */
const shownInMarker = (length: number) => {
  const caption = filled(length, "Figure 1. ");
  const inventory = buildInventory(caption, []);
  return injectFigureMarkers(caption, inventory, "pdf").markers[0]?.caption.length;
};

describe("the Caption scan", () => {
  it.each([
    ["a soft hyphen", "nine um\u00AD", "brellas", "nine umbrellas"],
    ["a printed soft hyphen", "nine um¬", "brellas", "nine umbrellas"],
    ["a Russian word break", "семеро ко-", "тов", "семеро котов"],
    ["a Russian hyphen before a capital", "северо-", "Запад", "северо- Запад"],
    ["an English compound", "a half-", "built shed", "a half-built shed"],
    ["an English dash before a capital", "a half-", "Built shed", "a half- Built shed"],
    ["nothing", "two", "goats", "two goats"],
  ])("joins a line that ends on %s", (_name, ...[text, next, joined]) => {
    expect(joinLine(text, next)).toBe(joined);
  });

  it("cuts a Caption longer than 300 characters", () => {
    expect([300, 301].map((length) => markCut("g".repeat(length)).endsWith("…"))).toEqual([false, true]);
  });

  it.each([
    ["a line", matchCaptionLine],
    ["an element", matchCaptionElement],
  ])("reads %s of 300 characters and no longer one", (_name, match) => {
    expect([300, 301].map((length) => match(filled(length, "Figure 1. "))?.label)).toEqual(["1", undefined]);
  });

  it("takes a line after 40 characters of running text for a reference", () => {
    expect([39, 40].map((length) => matchCaptionLine("Figure 1. Goats", filled(length))?.label)).toEqual([
      "1",
      undefined,
    ]);
  });
});

describe("a bare label", () => {
  it.each<[string, string, string[][]]>([
    ["with no line under it is a Figure without a Caption", "Figure 2\n\n", [["2", ""]]],
    ["with a lowercase line under it is a reference", "Figure 2\nshows goats", []],
    ["after running text is a reference", `${filled(40)}\nFigure 2\n\n`, []],
    ["with a full stop, after running text and a blank line, is a reference", `${filled(40)}\n\nFigure 2.\n\n`, []],
    ["with no full stop there is a Figure", `${filled(40)}\n\nFigure 2\n\n`, [["2", ""]]],
    ["with a full stop, after a finished sentence, is a Figure", "Goats.\n\nFigure 2.\n\n", [["2", ""]]],
    [
      "takes the line under a title of 30 characters",
      `Figure 2\n${filled(30, "Two goats ")}\nOn Ice\n\n`,
      [["2", `${filled(30, "Two goats ")} On Ice`]],
    ],
    [
      "leaves the line under a shorter title, and with it the title",
      `Figure 2\n${filled(29, "Two goats ")}\nOn Ice\n\n`,
      [["2", ""]],
    ],
  ])("%s", (_name, text, captions) => {
    expect(scan(text)).toEqual(captions);
  });
});

describe("the inventory", () => {
  it.each([
    ["four columns", "1 0 image 300"],
    ["a page that ends in a number", "a1 0 image 300 300 rgb 3 8 jpeg no 9 0 300 300 10K 5%"],
    ["an image number that starts with one", "1 0x image 300 300 rgb 3 8 jpeg no 9 0 300 300 10K 5%"],
    ["a page that is no number", "1a 0 image 300 300 rgb 3 8 jpeg no 9 0 300 300 10K 5%"],
    ["an image number that is no number", "1 x0 image 300 300 rgb 3 8 jpeg no 9 0 300 300 10K 5%"],
  ])("skips a row with %s", (_name, row) => {
    expect(parsePdfImagesList(row)).toEqual([]);
  });

  it.each([
    ["the width has none", "1 0 image 300 200 rgb 3 8 jpeg no 9 0 0 300 10K 5%"],
    ["the height has none", "1 0 image 300 200 rgb 3 8 jpeg no 9 0 300 0 10K 5%"],
    ["the row ends before it", "1 0 image 300 200"],
  ])("keeps no resolution when %s", (_name, row) => {
    const [image] = parsePdfImagesList(row);
    expect(image).toEqual({ page: 1, num: 0, type: "image", width: 300, height: 200 });
  });

  it.each([
    ["one square inch", {}, "raster"],
    ["less", { width: 299 }, "page-render"],
    ["an unknown size", { width: 1, xPpi: 0 }, "raster"],
  ])("shows a Figure by its raster of %s", (_name, change, source) => {
    const { entries } = buildInventory("Figure 1. Two goats.", [raster(change)]);
    expect(entries[0]?.source).toBe(source);
  });

  it.each<[string, number, number, boolean]>([
    ["images on half of the pages and 199 characters a page", 199, 1, true],
    ["200 characters a page", 200, 1, false],
    ["an image on fewer pages", 10, 0, false],
  ])("takes a Book for scanned: %s", (_name, ...[length, images, scanned]) => {
    const pages = [filled(length), ` ${filled(length)} `];
    expect(
      detectScanned(
        pages,
        [],
        Array.from({ length: images }, () => raster()),
      ),
    ).toBe(scanned);
  });

  it("takes a Book with a Caption for no scan", () => {
    expect(detectScanned(["Goats."], [{ page: 1, label: "1", text: "Goats" }], [raster()])).toBe(false);
  });

  it("takes a Book with no page for no scan", () => {
    expect(detectScanned([], [], [raster()])).toBe(false);
  });
});

describe("the place of a Figure", () => {
  it("orders the markers by place, a page start before a line of that page", () => {
    const text = "Goats.\nFigure 1. Two goats sleeping.";
    expect(places(text, entry(0, "1", "Two goats sleeping."), entry(1, "2", "Three ducks."))).toEqual([
      [1, 0],
      [0, 7],
    ]);
  });

  it("gives a line to one Figure only", () => {
    const text = "Goats.\nFigure 1. Two goats sleeping.";
    const twice = entry(0, "1", "Two goats sleeping.");
    expect(places(text, twice, { ...twice, index: 1 })).toEqual([
      [1, 0],
      [0, 7],
    ]);
  });

  it.each([
    ["Two goats", "1. Two goats"],
    ["", "1"],
  ])("gives a marker at the page start its label and the Caption %j", (caption, shown) => {
    expect(placeFigures("Goats.", [entry(0, "1", caption)], "pdf")[0]?.caption).toBe(shown);
  });

  it("leaves a line with the same words and another label", () => {
    expect(places("Goats.\nFigure 2. Two goats sleeping.", entry(0, "1", "Two goats sleeping."))).toEqual([[0, 0]]);
  });

  it.each([
    ["12 characters of it", "Twelve goats.", "Ducks.", "Twelve goats. They sleep on our kitchen roof.", 7],
    ["fewer", "Eleven cats", "Ducks.", "Eleven cats sleep on our kitchen roof.", 0],
    ["12 with the next line", "Two", "old goats.", "Two old goats. They sleep on our kitchen roof.", 7],
    ["fewer with the next line", "Two", "old cats", "Two old cats sleep on our kitchen roof.", 0],
    ["all of it and more", "Two", "old goats. Nobody sleeps.", "Two old goats.", 7],
    ["all of a shorter one", "Two", "old cats. Nobody sleeps.", "Two old cats", 0],
    ["its end only", "on our kitchen roof.", "Ducks.", "Two goats sleep on our kitchen roof.", 0],
    ["its end only, with the next line", "on our", "kitchen roof.", "Two goats sleep on our kitchen roof.", 0],
  ])("reads the Caption on a printed line that holds %s", (_name, ...[printed, next, caption, at]) => {
    expect(places(`Goats.\nFigure 1. ${printed}\n${next}\n\n`, entry(0, "1", caption))).toEqual([[0, at]]);
  });

  it("anchors on a bare label of its own page only", () => {
    const text = "Goats.\nFigure 1\n\n\fDucks.\nFigure 1\n\n\f";
    const second = { ...entry(0, "1", "Two goats sleeping."), page: 2 };
    expect(places(text, second)).toEqual([[0, text.lastIndexOf("Figure")]]);
  });

  it("cuts the Caption of a marker longer than 120 characters", () => {
    expect([120, 121].map(shownInMarker)).toEqual([120, 120]);
  });

  it.each([
    ["no Caption", { label: "1", caption: "" }],
    ["no label", { label: "", caption: "Two goats" }],
  ])("leaves the marker's Caption when the Figure has %s", (_name, figure) => {
    expect(indexedFigureCaption("Goats on ice", figure)).toBe("Goats on ice");
  });
});

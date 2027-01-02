// The limits of the Caption scan, the inventory and the marker placement: the last value taken and the first refused.

import { describe, expect, it } from "vitest";
import { joinLine, markCut, matchCaptionElement, matchCaptionLine } from "../../../src/domain/figures/captions.js";
import {
  buildInventory,
  detectScanned,
  parsePdfImagesList,
  type RasterImage,
} from "../../../src/domain/figures/inventory.js";
import { placeFigures } from "../../../src/domain/figures/markers.js";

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

describe("the inventory", () => {
  it.each([
    ["four columns", "1 0 image 300"],
    ["a page that is no number", "1a 0 image 300 300 rgb 3 8 jpeg no 9 0 300 300 10K 5%"],
    ["an image number that is no number", "1 x0 image 300 300 rgb 3 8 jpeg no 9 0 300 300 10K 5%"],
  ])("skips a row with %s", (_name, row) => {
    expect(parsePdfImagesList(row)).toEqual([]);
  });

  it("keeps no resolution when one side has none", () => {
    const [image] = parsePdfImagesList("1 0 image 300 200 rgb 3 8 jpeg no 9 0 0 300 10K 5%");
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
    ["12 characters of the Caption", "Twelve goats.", 7],
    ["fewer", "Eleven cats", 0],
  ])("anchors on a printed line that holds %s", (_name, printed, at) => {
    const text = `Goats.\nFigure 1. ${printed}\n\n`;
    expect(places(text, entry(0, "1", `${printed} They sleep on the roof of our kitchen.`))).toEqual([[0, at]]);
  });
});

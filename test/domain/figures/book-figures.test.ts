// What the other Slices get of a PDF's inventory (#965): its captioned entries under the index they have among all
// images, the Caption in the Book text's characters, the raster's number on its page, and a place in the Book text.
import { describe, expect, it } from "vitest";
import { bookFigures } from "../../../src/domain/figures/book-figures.js";
import type { RasterImage } from "../../../src/domain/figures/inventory.js";

const raster = (page: number, num: number, type = "image"): RasterImage => ({
  page,
  num,
  type,
  width: 900,
  height: 600,
  xPpi: 300,
  yPpi: 300,
});

const figuresOf = (pageText: string, rasters: RasterImage[] = [], text = pageText) =>
  bookFigures(text, "pdftotext", { pageText, rasters });

describe("bookFigures", () => {
  it("numbers a Figure among all images, and lists only those with a Caption", () => {
    const { figures, uncaptioned } = figuresOf("A cover.\fFigure 1. A lantern.\f", [raster(1, 0), raster(2, 1)]);
    expect([figures.map(({ index, label }) => [index, label]), uncaptioned]).toEqual([[[1, "1"]], 1]);
  });

  // pdfimages -f/-l numbers a page's images from 0, its transparency masks included
  it("gives the raster's number among everything pdfimages lists on its page", () => {
    const rasters = [raster(1, 0), raster(2, 1, "smask"), raster(2, 2)];
    const { figures } = figuresOf("A cover.\fFigure 1. A lantern.\f", rasters);
    expect(figures[0]?.raster).toEqual({ image: 1, width: 900, height: 600 });
  });

  it("gives no raster for a vector drawing, nor for a Figure of many tiles", () => {
    const tiles = [0, 1, 2].map((num) => raster(2, num));
    const { figures } = figuresOf("Figure 1. A plan.\fFigure 2. A mosaic.\f", tiles);
    expect(figures.map((figure) => "raster" in figure)).toEqual([false, false]);
  });

  it("places a Figure whose Caption the Book text lacks on the first line of its page", () => {
    const text = "Page one.\f\nPage two.\f";
    const { figures } = figuresOf("Page one.\fFigure 1. A lantern.\f", [], text);
    expect(text.slice(figures[0]?.offset)).toMatch(/^\s*Page two/);
  });

  it("marks a cut Caption with …, which the Book text's own characters have not", () => {
    const { figures } = figuresOf("Figure 1. A plan of the\n\nFigure 2. And so on...\n");
    expect(figures.map(({ caption }) => caption)).toEqual(["A plan of the…", "And so on..."]);
  });
});

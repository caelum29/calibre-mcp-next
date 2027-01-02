// The Figure rules version (ADR-0066, #965) is tied to what the rules make of one invented Book: a page for every
// Caption quirk and every layout case of this folder, with the kinds of raster a real PDF has. A rule changed
// without the version fails here, because a cached inventory of the same version is never read again.
import { createHash } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import type { ConverterLabel } from "../../../src/domain/book-text/converter-label.js";
import { normaliseText, ruleSetsFor } from "../../../src/domain/book-text/normalise.js";
import { bookFigures, FIGURE_RULES_VERSION, type BookFigures } from "../../../src/domain/figures/book-figures.js";
import { parseBboxLayout, type LayoutPage } from "../../../src/domain/figures/caption-layout.js";
import type { RasterImage } from "../../../src/domain/figures/inventory.js";
// oxlint-disable-next-line import/no-namespace -- the sample holds every fixture export
import * as quirks from "./fixtures/caption-quirks-107.js";

const LAYOUT_DIR = new URL("./fixtures/layout/", import.meta.url);

/** The label each layout fixture recovers, and its page. */
const LABELS: Record<string, string> = {
  "182-p30.html": "1.2",
  "74-p28.html": "1.4",
  "1234-p59.html": "4.1",
  "938-p145.html": "4.3",
  "182-p139.html": "6.1",
  "403-p102.html": "3.6",
};

/** A Caption longer than is kept, and one that stops in the middle of a clause. */
const CUT_PAGES = [
  `Figure 90.1. The ferry passes\n${"the lantern, the bakery and the north orchard, ".repeat(3)}\n`.padEnd(160) +
    `${"the mill, the bridge and the south garden, ".repeat(5)}`,
  "Figure 90.2. A plan of the",
];

const raster = (page: number, num: number, over: Partial<RasterImage> = {}): RasterImage => ({
  page,
  num,
  type: "image",
  width: 900,
  height: 600,
  xPpi: 300,
  yPpi: 300,
  ...over,
});

/** The invented Book: its raw text, its rasters and the layout of its pages with a bare label. */
function sample() {
  const quirkPages = [...Object.values(quirks).map(({ page }) => page), ...CUT_PAGES];
  const layoutFiles = readdirSync(LAYOUT_DIR)
    .filter((name) => LABELS[name] !== undefined)
    .toSorted();
  const layout = new Map<number, LayoutPage>();
  for (const [i, name] of layoutFiles.entries()) {
    const html = readFileSync(new URL(name, LAYOUT_DIR), "utf8");
    const page = parseBboxLayout(html, new Set([1])).get(1);
    if (page) layout.set(quirkPages.length + i + 1, page);
  }
  const pages = [...quirkPages, ...layoutFiles.map((name) => `Figure ${LABELS[name] ?? ""}\n`)];
  // as many kinds of page as there are: one raster, none, a mask beside it, an icon, a mosaic of tiles
  const kinds = [
    (page: number) => [raster(page, page * 10)],
    () => [],
    (page: number) => [raster(page, page * 10, { type: "smask" }), raster(page, page * 10 + 1)],
    (page: number) => [raster(page, page * 10, { width: 60, height: 60 })],
    (page: number) => [0, 1, 2, 3, 4, 5].map((i) => raster(page, page * 10 + i)),
  ];
  const rasters = pages.flatMap((_, i) => kinds[i % kinds.length]?.(i + 1) ?? []);
  return { raw: pages.join("\n\f"), sources: { pageText: pages.join("\n\f"), rasters, layout } };
}

function figuresFrom(converter: ConverterLabel): BookFigures {
  const { raw, sources } = sample();
  return bookFigures(normaliseText(raw, ruleSetsFor(converter)).text, converter, sources);
}

const fingerprint = ({ figures, uncaptioned }: BookFigures): string =>
  createHash("sha256").update(JSON.stringify({ figures, uncaptioned })).digest("hex");

// A changed fingerprint here means the same PDF now has other Figures: raise FIGURE_RULES_VERSION and add a row for
// it. Never edit the row of a version that has shipped.
const FINGERPRINTS = new Map<number, Partial<Record<ConverterLabel, string>>>([
  [
    1,
    {
      pdftotext: "51baf18bfba100052710ec7f2acdc75dc69125ad2e09c3fa80cb48e2e6579a18",
      "ebook-convert": "c8773a644c1c0c7adc4256a4cc8e474ed3aa28b982319795a36f08be98730800",
    },
  ],
]);

describe("the Figure rules version", () => {
  it("names what the rules make of the sample, placed in the text of either converter", () => {
    expect(
      {
        pdftotext: fingerprint(figuresFrom("pdftotext")),
        "ebook-convert": fingerprint(figuresFrom("ebook-convert")),
      },
      `The Figures changed: raise FIGURE_RULES_VERSION (now ${FIGURE_RULES_VERSION}) and record its fingerprints`,
    ).toEqual(FINGERPRINTS.get(FIGURE_RULES_VERSION));
  });

  // a rule the sample never reaches could change without moving a fingerprint
  it("has a sample with every kind of Figure", () => {
    const { figures, uncaptioned } = figuresFrom("pdftotext");
    const recovered = figures.filter(({ label, caption }) => Object.values(LABELS).includes(label) && caption !== "");
    expect({
      withRaster: figures.some(({ raster: shown }) => shown !== undefined),
      withoutRaster: figures.some(({ raster: shown }) => shown === undefined),
      labelOnly: figures.some(({ caption }) => caption === ""),
      cut: figures.some(({ caption }) => caption.endsWith("…")),
      unplaced: figuresFrom("ebook-convert").figures.some(({ offset }) => offset === undefined),
      fromLayout: recovered.length,
      uncaptioned: uncaptioned > 0,
    }).toEqual({
      withRaster: true,
      withoutRaster: true,
      labelOnly: true,
      cut: true,
      unplaced: true,
      fromLayout: 6,
      uncaptioned: true,
    });
  });
});

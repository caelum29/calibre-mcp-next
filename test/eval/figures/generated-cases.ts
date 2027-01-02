// PDF layouts that #853 lists because no open-licensed Book has them, drawn by the test builders, so that every box
// and Caption is known (#965). They check the extraction in CI and do not count in the golden set's bar. `gives` is
// what the extraction gives today; `missing` says what is still wrong with it, and no case without it may be wrong.

import type { PdfBox, PdfItem, PdfPage } from "../../fixtures/books/pdf.js";
import type { Verdict } from "./golden-set.js";

/** A Figure a case draws, as the golden set describes one. */
export interface DrawnFigure {
  label: string;
  caption: string;
  page: number;
  box: PdfBox;
  /** How many captioned Figures the page has. */
  entries: number;
  gives: Verdict;
  /** What is wrong today, with the ticket that repairs it when there is one. */
  missing?: string;
}

export interface GeneratedCase {
  name: string;
  pages: PdfPage[];
  figures: DrawnFigure[];
  /** Pages that must have no captioned Figure. */
  without?: number[];
}

const CLEAN: Verdict = { found: true, caption: "exact", crop: "ok", entries: "ok" };
// a Figure that no single raster shows gets the part of its page above the Caption, over the whole width
const BAND: Verdict = { ...CLEAN, crop: "loose" };
const WIDE_CROP = "a crop takes the whole width of the page, and what stands above the Figure";

const PAINT_ORDER = "the n-th Caption takes the n-th raster in the order the page draws them";

const LEADING = 14;
const LEFT = 60;

/** Lines set under each other from `top`, as one block. */
const block = (lines: readonly string[], [left, top]: [number, number]): PdfItem[] =>
  lines.map((text, row) => ({ text, at: [left, top + row * LEADING] }));

const PROSE = [
  "The harbour keeps its own count of the boats that leave before the sun is up, and the",
  "keeper writes each of them down in a book that nobody else has ever asked to read.",
  "In the winter months the count is short and the pages stay almost white.",
];
const NARROW_PROSE = [
  "The harbour keeps its own count of the",
  "boats that leave before the sun is up,",
  "and the keeper writes them down in a",
  "book that nobody else asked to read.",
];

/** A raster of its own colours for each seed, big enough on paper to be a Figure. */
const picture = (seed: number, box: PdfBox): PdfItem => ({ raster: seed, pixels: 256, box });

const LONG_CAPTION = [
  "Figure 6.1. The way of a letter from the lighthouse to the town, drawn for every season of",
  "the year, with the boat that carries it in summer, the cart that carries it over the dry",
  "sand in autumn, the sledge that waits for the ice in the middle of winter, and the keeper",
  "who walks the whole road alone each spring, when the ice is too thin for a sledge and the",
  "water is still too rough for a boat.",
];

export const GENERATED_CASES: readonly GeneratedCase[] = [
  {
    name: "a Caption above its figure",
    pages: [
      {
        items: [
          ...block(PROSE, [LEFT, 60]),
          ...block(["Figure 1.1. Boats that left the harbour before dawn."], [LEFT, 130]),
          picture(1, [130, 160, 430, 360]),
          ...block(PROSE, [LEFT, 390]),
        ],
      },
    ],
    figures: [
      {
        label: "1.1",
        caption: "Boats that left the harbour before dawn.",
        page: 1,
        box: [130, 160, 430, 360],
        entries: 1,
        gives: CLEAN,
      },
    ],
  },
  {
    name: "a label printed as Fig.",
    pages: [
      {
        items: [
          picture(2, [130, 60, 430, 260]),
          ...block(["Fig. 2. The lantern room after the storm."], [LEFT, 280]),
          ...block(PROSE, [LEFT, 330]),
        ],
      },
    ],
    figures: [
      {
        label: "2",
        caption: "The lantern room after the storm.",
        page: 1,
        box: [130, 60, 430, 260],
        entries: 1,
        gives: CLEAN,
      },
    ],
  },
  {
    name: "two figures side by side, drawn in the other order than their Captions",
    pages: [
      {
        items: [
          picture(4, [320, 60, 520, 260]),
          picture(3, [60, 60, 260, 260]),
          ...block(["Figure 3.1. The old pier."], [LEFT, 280]),
          ...block(["Figure 3.2. The new pier."], [320, 280]),
          ...block(PROSE, [LEFT, 340]),
        ],
      },
    ],
    figures: [
      {
        label: "3.1",
        caption: "The old pier.",
        page: 1,
        box: [60, 60, 260, 260],
        entries: 2,
        gives: { ...CLEAN, crop: "wrong figure" },
        missing: PAINT_ORDER,
      },
      {
        label: "3.2",
        caption: "The new pier.",
        page: 1,
        box: [320, 60, 520, 260],
        entries: 2,
        gives: { ...CLEAN, crop: "wrong figure" },
        missing: PAINT_ORDER,
      },
    ],
  },
  {
    // the Figure is on its Caption's page and is not paired across the page break: nothing but the order says whose
    // raster the page before shows, and a wrong picture under a right Caption is worse than none. Its box is on that
    // page before, so a crop of the Caption's page is not this Figure (README, "Generated cases")
    name: "a Caption on the page after its figure",
    pages: [
      { items: [...block(PROSE, [LEFT, 60]), picture(5, [130, 300, 430, 500])] },
      { items: [...block(["Figure 4.1. The road over the dunes."], [LEFT, 60]), ...block(PROSE, [LEFT, 110])] },
    ],
    figures: [
      {
        label: "4.1",
        caption: "The road over the dunes.",
        page: 2,
        box: [130, 300, 430, 500],
        entries: 1,
        gives: { ...CLEAN, crop: "wrong figure" },
        missing: "the picture is on the page before, which its Caption does not say",
      },
    ],
    without: [1],
  },
  {
    name: "Рис. typed with a Latin c",
    pages: [
      {
        items: [
          picture(6, [130, 60, 430, 260]),
          ...block(["Ри\u0063. 5.1. Дорога от маяка к городу."], [LEFT, 280]),
          ...block(PROSE, [LEFT, 330]),
        ],
      },
    ],
    figures: [
      {
        label: "5.1",
        caption: "Дорога от маяка к городу.",
        page: 1,
        box: [130, 60, 430, 260],
        entries: 1,
        gives: { found: false, caption: "none", crop: "none", entries: "wrong" },
        missing: "the Caption scan knows the Cyrillic letter only",
      },
    ],
  },
  {
    name: "a Caption longer than 300 characters",
    pages: [{ items: [picture(7, [130, 60, 430, 260]), ...block(LONG_CAPTION, [LEFT, 280])] }],
    figures: [
      {
        label: "6.1",
        caption: LONG_CAPTION.join(" ").replace("Figure 6.1. ", ""),
        page: 1,
        box: [130, 60, 430, 260],
        entries: 1,
        gives: { ...CLEAN, caption: "prefix" },
        missing: "a Caption is cut at 300 characters (#970)",
      },
    ],
  },
  {
    name: "a paragraph that starts with a reference",
    pages: [
      {
        items: [
          ...block(PROSE, [LEFT, 60]),
          ...block(["Figure 3.2 shows the count of one winter, which we come back to below.", ...PROSE], [LEFT, 130]),
        ],
      },
    ],
    figures: [],
    without: [1],
  },
  {
    name: "a logo and a rule on every page",
    pages: [1, 2, 3].map((page) => ({
      items: [
        { raster: 8, pixels: 32, box: [500, 30, 530, 60] },
        { raster: 9, pixels: 8, box: [60, 70, 530, 71] },
        ...block([`Page ${page} of the harbour book.`, ...PROSE], [LEFT, 100]),
      ],
    })),
    figures: [],
    without: [1, 2, 3],
  },
  {
    name: "one figure of four rasters",
    pages: [
      {
        items: [
          picture(10, [60, 60, 280, 200]),
          picture(11, [290, 60, 510, 200]),
          picture(12, [60, 210, 280, 350]),
          picture(13, [290, 210, 510, 350]),
          ...block(["Figure 7.1. Four views of the same bay."], [LEFT, 370]),
          ...block(PROSE, [LEFT, 420]),
        ],
      },
    ],
    figures: [
      {
        label: "7.1",
        caption: "Four views of the same bay.",
        page: 1,
        box: [60, 60, 510, 350],
        entries: 1,
        gives: BAND,
        missing: WIDE_CROP,
      },
    ],
  },
  {
    name: "a vector drawing",
    pages: [
      {
        items: [
          { drawing: [130, 60, 430, 260] },
          ...block(["Figure 8.1. A plan of the sea wall."], [LEFT, 280]),
          ...block(PROSE, [LEFT, 330]),
        ],
      },
    ],
    figures: [
      {
        label: "8.1",
        caption: "A plan of the sea wall.",
        page: 1,
        box: [130, 60, 430, 260],
        entries: 1,
        gives: BAND,
        missing: WIDE_CROP,
      },
    ],
  },
  {
    name: "a figure across both columns of a page",
    pages: [
      {
        items: [
          ...block(NARROW_PROSE, [LEFT, 60]),
          ...block(NARROW_PROSE, [320, 60]),
          picture(14, [60, 140, 530, 340]),
          ...block(["Figure 9.1. The whole coast, from the mill to the lighthouse."], [LEFT, 356]),
          ...block(NARROW_PROSE, [LEFT, 400]),
          ...block(NARROW_PROSE, [320, 400]),
        ],
      },
    ],
    figures: [
      {
        label: "9.1",
        caption: "The whole coast, from the mill to the lighthouse.",
        page: 1,
        box: [60, 140, 530, 340],
        entries: 1,
        gives: CLEAN,
      },
    ],
  },
];

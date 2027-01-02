// The shape of a tier of the Figures golden set (#853, #903): the Golden figures of each Book file, what the
// Old server returns for each, and the verdict frozen today. Both tiers have it: the open one is committed here,
// the local one lies outside the repository. The loader refuses a label that no extraction could reach.

import { readFileSync } from "node:fs";
import { z } from "zod";

import { characterClean } from "../../../src/domain/book-text/normalise.js";
import { compareVerdicts } from "./score.js";

/** The values of the two graded checks, from worst to best. */
export const CAPTION_VERDICTS = ["none", "wrong", "prefix", "exact"] as const;
export const CROP_VERDICTS = ["none", "wrong figure", "loose", "ok"] as const;

const entriesVerdict = z.enum(["wrong", "ok"]);
const verdict = z.strictObject({
  found: z.boolean(),
  caption: z.enum(CAPTION_VERDICTS),
  crop: z.enum(CROP_VERDICTS),
  entries: entriesVerdict,
});

/** The four checks of one Golden figure. */
export type Verdict = z.infer<typeof verdict>;

/** Left, top, right and bottom in PDF points, from the top left corner of the page. */
export const box = z
  .tuple([z.number(), z.number(), z.number(), z.number()])
  .refine(([left, top, right, bottom]) => left < right && top < bottom, "the box is empty");

const labelled = {
  /** Its number in the tables of #903. */
  n: z.number().int(),
  label: z.string().min(1),
  caption: z
    .string()
    .min(1)
    // the server returns Captions normalised, so a ligature here could never be matched
    .refine((text) => characterClean(text) === text, "the Caption is not in the normalised form"),
  /** How many captioned Figures its page, or its EPUB document, has. */
  entries: z.number().int().positive(),
  /** Its Old extraction score. */
  old: verdict,
  /** What the extraction gives today; a change of it says why in its PR. */
  frozen: verdict,
};

const notWorseThanOld = <T extends { old: Verdict; frozen: Verdict }>(figure: T) =>
  compareVerdicts(figure.old, figure.frozen) !== "worse";
const WORSE = "the frozen verdict is worse than the Old extraction score";

const pdfFigure = z.strictObject({ ...labelled, page: z.number().int().positive(), box });
const epubFigure = z.strictObject({ ...labelled, document: z.string(), image: z.string() });
const negativePage = z.strictObject({
  n: z.number().int(),
  page: z.number().int().positive(),
  old: entriesVerdict,
  frozen: entriesVerdict,
});

const bookFile = { library: z.string(), book: z.number().int(), file: z.string() };
const goldenBook = z.discriminatedUnion("format", [
  z.strictObject({
    ...bookFile,
    format: z.literal("pdf"),
    figures: z.array(pdfFigure.refine(notWorseThanOld, WORSE)),
    /** Pages that have no captioned Figure, and look as if they had. */
    negativePages: z.array(negativePage).default([]),
  }),
  z.strictObject({
    ...bookFile,
    format: z.literal("epub"),
    figures: z.array(epubFigure.refine(notWorseThanOld, WORSE)),
  }),
]);
const goldenSet = z.strictObject({ books: z.array(goldenBook).min(1) });

export type GoldenFigure = z.infer<typeof pdfFigure> | z.infer<typeof epubFigure>;
export type GoldenBook = z.infer<typeof goldenBook>;
export type GoldenSet = z.infer<typeof goldenSet>;

/** The tier the JSON file at `path` holds; throws on one that does not have the shape. */
export function loadGoldenSet(path: string): GoldenSet {
  return goldenSet.parse(JSON.parse(readFileSync(path, "utf8")));
}

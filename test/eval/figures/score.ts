// The four checks of a Golden figure (#853, Q3): found, Caption, crop and entries, and whether a verdict got
// worse or better.

import type { ExtractedFigure } from "./extraction.js";
import type { Box, GoldenFigure, Verdict } from "./golden-set.js";

/** The values of the two graded checks, from worst to best. */
export const CAPTION_VERDICTS = ["none", "wrong", "prefix", "exact"] as const;
export const CROP_VERDICTS = ["none", "wrong figure", "loose", "ok"] as const;

/** In place of a box, and as its crop: the extraction computes no crop for this kind of Figure yet (#967). */
export const NOT_COMPUTED = "not computed";

/** What of a Golden figure the checks read. */
type Scored<T> = T extends unknown ? Omit<T, "n" | "old" | "frozen"> : never;
export type ScoredFigure = Scored<GoldenFigure>;

/** What a run gives a Golden figure: a verdict, or one whose crop the extraction does not compute yet. */
export type RunVerdict = Omit<Verdict, "crop"> & { crop: Verdict["crop"] | typeof NOT_COMPUTED };

/** How a verdict differs from the one before. */
export type Change = "same" | "worse" | "better";

// the overlap from which a crop is the Figure, and the one below which it is another one (#853, Q3)
const CROP_OK = 0.7;
const CROP_WRONG = 0.3;

const sameLabel = (a: string, b: string) => a.replaceAll(/[-–]/g, ".") === b.replaceAll(/[-–]/g, ".");

/** Whether the entry stands where the Golden figure does: on its page, or in its EPUB document. */
function samePlace(golden: ScoredFigure, entry: ExtractedFigure): boolean {
  if ("page" in golden) return "page" in entry && entry.page === golden.page;
  return "document" in entry && entry.document === golden.document;
}

const comparable = (text: string) => text.normalize("NFC").replaceAll(/\s+/g, " ").trim();

function captionVerdict(expected: string, returned: string): Verdict["caption"] {
  const want = comparable(expected);
  const got = comparable(returned);
  if (got === want) return "exact";
  // the mark of a cut is not in the book
  const kept = got.replace(/…$/, "");
  return kept !== "" && want.startsWith(kept) ? "prefix" : "wrong";
}

const area = ([left, top, right, bottom]: Box) => Math.max(0, right - left) * Math.max(0, bottom - top);

/** Intersection over union of two boxes, 0 to 1. */
function overlap(a: Box, b: Box): number {
  const shared = area([Math.max(a[0], b[0]), Math.max(a[1], b[1]), Math.min(a[2], b[2]), Math.min(a[3], b[3])]);
  return shared / (area(a) + area(b) - shared);
}

function cropVerdict(golden: ScoredFigure, entry: ExtractedFigure): RunVerdict["crop"] {
  if ("image" in golden) return "image" in entry && entry.image === golden.image ? "ok" : "wrong figure";
  if (!("page" in entry) || entry.box === undefined) return "none";
  // a Figure that lost its raster has lost its crop
  if (entry.box === NOT_COMPUTED) return golden.raster === true ? "none" : NOT_COMPUTED;
  const shared = overlap(golden.box, entry.box);
  if (shared >= CROP_OK) return "ok";
  return shared < CROP_WRONG ? "wrong figure" : "loose";
}

/** The verdict on `golden`, from every Figure the extraction returned for its Book file. */
export function scoreFigure(golden: ScoredFigure, extracted: readonly ExtractedFigure[]): RunVerdict {
  const here = extracted.filter((entry) => samePlace(golden, entry));
  const entries = here.length === golden.entries ? "ok" : "wrong";
  const entry = here.find(({ label }) => sameLabel(label, golden.label));
  if (entry === undefined) return { found: false, caption: "none", crop: "none", entries };
  return {
    found: true,
    caption: captionVerdict(golden.caption, entry.caption),
    crop: cropVerdict(golden, entry),
    entries,
  };
}

const ranks = ({ found, caption, entries }: RunVerdict) => [
  Number(found),
  CAPTION_VERDICTS.indexOf(caption),
  Number(entries === "ok"),
];

/** How far the crop moved; not at all while it is not computed, so the frozen crop waits for the one of #967. */
const cropStep = (before: Verdict["crop"], after: RunVerdict["crop"]): number =>
  after === NOT_COMPUTED ? 0 : CROP_VERDICTS.indexOf(after) - CROP_VERDICTS.indexOf(before);

/** The entries check of a page that should have no Figure. */
export const scoreNegativePage = (page: number, extracted: readonly ExtractedFigure[]): Verdict["entries"] =>
  extracted.some((entry) => "page" in entry && entry.page === page) ? "wrong" : "ok";

/** Clean is right in every check; a Figure that was not found has no exact Caption. */
export const isClean = ({ caption, crop, entries }: RunVerdict): boolean =>
  caption === "exact" && crop === "ok" && entries === "ok";

/** Worse when any check is worse, whatever the others gained. */
export function compareVerdicts(before: Verdict, after: RunVerdict): Change {
  const was = ranks(before);
  const steps = ranks(after).map((rank, check) => rank - (was[check] ?? 0));
  steps.push(cropStep(before.crop, after.crop));
  if (steps.some((step) => step < 0)) return "worse";
  return steps.some((step) => step > 0) ? "better" : "same";
}

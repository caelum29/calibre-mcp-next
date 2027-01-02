// Runs one tier of the Figures golden set through an extraction and reports it: the open tier passes or fails,
// the local tier only shows its table (ADR-0058). A tier that did not run says why and never counts as passed.

import { resolve } from "node:path";

import type { BookFile, Extraction } from "./extraction.js";
import type { GoldenBook, GoldenSet, Verdict } from "./golden-set.js";
import { compareVerdicts, isClean, scoreFigure, scoreNegativePage, type Change } from "./score.js";

/** A tier: its set and the folder its file paths start from. */
export interface Tier {
  set: GoldenSet;
  root: string;
}

/** Whether the tier passed, and its report. */
export interface TierReport {
  pass: boolean;
  lines: string[];
}

/** One Golden figure or negative page after the run, its verdicts in words. */
interface Row {
  n: number;
  book: string;
  /** The Figure label, or the page of a negative page. */
  place: string;
  before: string;
  after: string;
  change: Change;
  /** Whether every check of it is right, before and now. */
  cleanBefore: boolean;
  clean: boolean;
}
interface Run {
  figures: Row[];
  pages: Row[];
}

const fileOf = ({ root }: Tier, { library, book, format, file }: GoldenBook): BookFile => ({
  library,
  book,
  format,
  path: resolve(root, file),
});

/** Why `extraction` cannot run `tier`, or undefined when it can. */
export function skipReason(tier: Tier, extraction: Extraction): string | undefined {
  return tier.set.books.map((book) => extraction.missing(fileOf(tier, book))).find((reason) => reason !== undefined);
}

const inWords = ({ found, caption, crop, entries }: Verdict) =>
  found ? `Caption ${caption}, crop ${crop}, entries ${entries}` : `not found, entries ${entries}`;

const pageChange = (before: Verdict["entries"], after: Verdict["entries"]): Change => {
  if (before === after) return "same";
  return after === "ok" ? "better" : "worse";
};

/** Asks the extraction for each Book file once and compares what it gives with the frozen verdicts. */
async function runTier(tier: Tier, extraction: Extraction): Promise<Run> {
  const run: Run = { figures: [], pages: [] };
  // one Book after another: the files reach 56 MB, and each is read by programs of its own
  for (const golden of tier.set.books) {
    const extracted = await extraction.figuresOf(fileOf(tier, golden));
    const book = `${golden.library} ${golden.book}`;
    for (const figure of golden.figures) {
      const now = scoreFigure(figure, extracted);
      run.figures.push({
        n: figure.n,
        book,
        place: figure.label,
        before: inWords(figure.frozen),
        after: inWords(now),
        change: compareVerdicts(figure.frozen, now),
        cleanBefore: isClean(figure.frozen),
        clean: isClean(now),
      });
    }
    for (const { n, page, frozen } of golden.format === "pdf" ? golden.negativePages : []) {
      const now = scoreNegativePage(page, extracted);
      run.pages.push({
        n,
        book,
        place: String(page),
        before: `entries ${frozen}`,
        after: `entries ${now}`,
        change: pageChange(frozen, now),
        cleanBefore: frozen === "ok",
        clean: now === "ok",
      });
    }
  }
  return run;
}

const counted = (rows: readonly Row[]) => {
  const count = (change: Change) => rows.filter((row) => row.change === change).length;
  return `${count("worse")} worse and ${count("better")} better`;
};

const REFREEZE = ". Freeze the new verdict in the set's file and give the reason in the PR";

/** The open tier: passes only when it ran and every verdict is the frozen one. */
export async function reportOpenTier(tier: Tier, extraction: Extraction): Promise<TierReport> {
  const skipped = skipReason(tier, extraction);
  if (skipped !== undefined) return { pass: false, lines: [`Open tier: skipped: ${skipped}`] };
  const { figures, pages } = await runTier(tier, extraction);
  const clean = `${figures.filter((row) => row.clean).length} of ${figures.length} Golden figures clean`;
  const empty = `${pages.filter((row) => row.clean).length} of ${pages.length} negative pages empty`;
  const named = [
    ...figures.map((row) => ({ ...row, place: `Figure ${row.place}` })),
    ...pages.map((row) => ({ ...row, place: `page ${row.place}` })),
  ];
  const changed = named.filter(({ change }) => change !== "same");
  const pass = changed.length === 0;
  const verdict = pass ? "PASS, every verdict as frozen" : `FAIL, ${counted(changed)}`;
  const details = changed.map(
    ({ n, book, place, before, after, change }) =>
      `- ${n}, ${book}, ${place} is ${change}: ${before} → ${after}${change === "better" ? REFREEZE : ""}`,
  );
  return { pass, lines: [`Open tier: ${verdict}: ${clean}, ${empty}`, ...details] };
}

/** The local tier: each figure before (the frozen verdict) and after, named by Book id and Figure label only. */
export async function reportLocalTier(tier: Tier, extraction: Extraction): Promise<string[]> {
  const skipped = skipReason(tier, extraction);
  if (skipped !== undefined) return [`Local tier: skipped: ${skipped}`];
  const { figures } = await runTier(tier, extraction);
  const clean = figures.filter((row) => row.clean).length;
  const cleanBefore = figures.filter((row) => row.cleanBefore).length;
  return [
    `Local tier: ${clean} of ${figures.length} Golden figures clean, before ${cleanBefore} of ${figures.length}: ${counted(figures)}`,
    "",
    "| n | Book | Figure | before | after | change |",
    "| --- | --- | --- | --- | --- | --- |",
    ...figures.map(({ n, book, place, before, after, change }) =>
      ["", n, book, place, before, after, change === "same" ? "" : change, ""].join(" | ").trim(),
    ),
  ];
}

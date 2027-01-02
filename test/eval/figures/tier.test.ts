// A tier run through a made-up extraction: the open tier passes only on the frozen verdicts and never when it was
// skipped; the local tier reports, and its table names a Figure by Book id and label only.
import { describe, expect, it } from "vitest";

import { tempDir, write } from "../../hooks/temp-repo.js";
import { fromBookFiles, type ExtractedFigure } from "./extraction.js";
import type { GoldenBook, GoldenSet, Verdict } from "./golden-set.js";
import { NOT_COMPUTED } from "./score.js";
import { reportLocalTier, reportOpenTier, type Tier } from "./tier.js";

const CUT: Verdict = { found: true, caption: "prefix", crop: "ok", entries: "ok" };
const entry = { label: "3.2", caption: "A kettle", page: 7, box: [100, 100, 200, 200] } satisfies ExtractedFigure;

const figure = {
  n: 1,
  label: "3.2",
  caption: "A kettle and its lid.",
  entries: 1,
  page: 7,
  box: [100, 100, 200, 200] satisfies [number, number, number, number],
  old: CUT,
  frozen: CUT,
};
const book = {
  library: "Kitchen",
  book: 5,
  format: "pdf",
  file: "kettles.pdf",
  figures: [figure],
  negativePages: [{ n: 2, page: 9, old: "ok", frozen: "ok" }],
} satisfies GoldenBook;
const set: GoldenSet = { books: [book] };

/** The tier on a disk that has its Book file, or has none. */
function tier({ files = true } = {}): Tier {
  const root = tempDir();
  if (files) write(root, "kettles.pdf", "%PDF");
  return { set, root };
}
const answering = (...figures: ExtractedFigure[]) => fromBookFiles(() => Promise.resolve(figures));

describe("the open tier", () => {
  it("passes on the frozen verdicts, and counts the clean figures and the empty negative pages", async () => {
    expect(await reportOpenTier(tier(), answering(entry))).toEqual({
      pass: true,
      lines: ["Open tier: PASS, every verdict as frozen: 0 of 1 Golden figures clean, 1 of 1 negative pages empty"],
    });
  });

  it("fails on a worse verdict and names both", async () => {
    expect(await reportOpenTier(tier(), answering({ ...entry, caption: "A pot" }))).toEqual({
      pass: false,
      lines: [
        "Open tier: FAIL, 1 worse and 0 better: 0 of 1 Golden figures clean, 1 of 1 negative pages empty",
        "- 1, Kitchen 5, Figure 3.2 is worse: Caption prefix, crop ok, entries ok → Caption wrong, crop ok, entries ok",
      ],
    });
  });

  it("asks for a re-freeze with a reason on a better verdict", async () => {
    expect(await reportOpenTier(tier(), answering({ ...entry, caption: figure.caption }))).toEqual({
      pass: false,
      lines: [
        "Open tier: FAIL, 0 worse and 1 better: 1 of 1 Golden figures clean, 1 of 1 negative pages empty",
        "- 1, Kitchen 5, Figure 3.2 is better: Caption prefix, crop ok, entries ok → Caption exact, crop ok, entries ok. Freeze the new verdict in the set's file and give the reason in the PR",
      ],
    });
  });

  it("fails on a Figure found on a negative page", async () => {
    expect(await reportOpenTier(tier(), answering(entry, { ...entry, page: 9 }))).toEqual({
      pass: false,
      lines: [
        "Open tier: FAIL, 1 worse and 0 better: 0 of 1 Golden figures clean, 0 of 1 negative pages empty",
        "- 2, Kitchen 5, page 9 is worse: entries ok → entries wrong",
      ],
    });
  });

  it("is skipped, and does not pass, without the Book files", async () => {
    const without = tier({ files: false });
    expect(await reportOpenTier(without, answering(entry))).toEqual({
      pass: false,
      lines: [`Open tier: skipped: no book file of Kitchen 5 at ${without.root}/kettles.pdf`],
    });
  });

  it("is skipped, and does not pass, while no Figures code is connected", async () => {
    expect(await reportOpenTier(tier(), fromBookFiles(undefined))).toEqual({
      pass: false,
      lines: ["Open tier: skipped: no Figures code is connected yet"],
    });
  });
});

describe("a tier with Figures that are not measured yet", () => {
  const epub = {
    library: "Kitchen",
    book: 6,
    format: "epub",
    file: "kettles.pdf",
    figures: [
      { n: 3, label: "1", caption: "A lid", entries: 1, document: "a.xhtml", image: "a.png", old: CUT, frozen: CUT },
    ],
  } satisfies GoldenBook;
  const noEpub = fromBookFiles(
    () => Promise.resolve([{ ...entry, box: NOT_COMPUTED }]),
    ({ format }) => (format === "epub" ? "no EPUB yet" : undefined),
  );
  const both = () => ({ ...tier(), set: { books: [epub, book] } });
  const NOT_RUN = "- not run: Kitchen 6, 1 Golden figures: no EPUB yet";

  it("passes the open tier, counts the crops it left out and names the Book it did not run", async () => {
    const { pass, lines } = await reportOpenTier(both(), noEpub);
    expect([pass, lines]).toEqual([
      true,
      [
        "Open tier: PASS, every verdict as frozen: 0 of 1 Golden figures clean, 1 of 1 negative pages empty; 1 crops not computed yet, left out (#967)",
        NOT_RUN,
      ],
    ]);
  });

  it("shows the same in the local tier, above its table", async () => {
    expect((await reportLocalTier(both(), noEpub)).slice(0, 3)).toEqual([
      "Local tier: 0 of 1 Golden figures clean, before 0 of 1: 0 worse and 0 better; 1 crops not computed yet, left out (#967)",
      NOT_RUN,
      "",
    ]);
  });
});

describe("the local tier", () => {
  it("shows each figure before and after, and no Caption", async () => {
    expect(await reportLocalTier(tier(), answering({ ...entry, caption: figure.caption }))).toEqual([
      "Local tier: 1 of 1 Golden figures clean, before 0 of 1: 0 worse and 1 better",
      "",
      "| n | Book | Figure | before | after | change |",
      "| --- | --- | --- | --- | --- | --- |",
      "| 1 | Kitchen 5 | 3.2 | Caption prefix, crop ok, entries ok | Caption exact, crop ok, entries ok | better |",
    ]);
  });

  it("leaves the change of an unchanged figure empty, and says when one is not found", async () => {
    const lost = { ...CUT, found: false, caption: "none", crop: "none", entries: "wrong" } satisfies Verdict;
    const unfound: GoldenSet = { books: [{ ...book, figures: [{ ...figure, old: lost, frozen: lost }] }] };
    expect((await reportLocalTier({ ...tier(), set: unfound }, answering())).at(-1)).toBe(
      "| 1 | Kitchen 5 | 3.2 | not found, entries wrong | not found, entries wrong |  |",
    );
  });

  it("says why it was skipped", async () => {
    const without = tier({ files: false });
    expect(await reportLocalTier(without, answering(entry))).toEqual([
      `Local tier: skipped: no book file of Kitchen 5 at ${without.root}/kettles.pdf`,
    ]);
  });
});

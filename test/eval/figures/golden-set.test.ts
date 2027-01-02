// The committed open tier: what it holds, that the Old server's recorded answers score as #903 recorded them, and
// what the loader refuses in a set.
import { join } from "node:path";
import { describe, expect, it } from "vitest";

import { tempDir, write } from "../../hooks/temp-repo.js";
import { fromAnswers } from "./extraction.js";
import { loadGoldenSet, type Verdict } from "./golden-set.js";
import { scoreFigure } from "./score.js";

const OPEN_TIER = join(import.meta.dirname, "open-tier.json");
const OLD_ANSWERS = join(import.meta.dirname, "old-answers.json");

describe("the open tier's file", () => {
  it("holds 13 Golden figures and 3 negative pages (#853, Q10)", () => {
    const { books } = loadGoldenSet(OPEN_TIER);
    const figures = books.flatMap((book) => book.figures.map(({ label }) => `${book.book} ${label}`));
    const pages = books.flatMap((book) =>
      book.format === "pdf" ? book.negativePages.map(({ page }) => `${book.book} p.${page}`) : [],
    );
    expect({ figures: figures.toSorted(), pages: pages.toSorted() }).toEqual({
      figures: [
        "13 2.2",
        "13 2.5",
        "13 21.10",
        "13 24.11",
        "13 4.6",
        "13 5.13",
        "14 1.1",
        "14 2.11",
        "14 2.3",
        "14 2.7",
        "14 5.5",
        "21 1.1.10",
        "21 4.1.2",
      ],
      pages: ["10 p.128", "12 p.250", "14 p.300"],
    });
  });

  it("gives each Golden figure its Old extraction score, fed the Old server's answers: 1 of 13 clean", async () => {
    const answers = fromAnswers([OLD_ANSWERS]);
    const scored = await Promise.all(
      loadGoldenSet(OPEN_TIER).books.map(async ({ figures, ...book }) => {
        const extracted = await answers.figuresOf({ ...book, path: "", pages: new Set() });
        return figures.map((figure) => ({ n: figure.n, old: figure.old, now: scoreFigure(figure, extracted) }));
      }),
    );
    const all = scored.flat();
    const clean = all.filter(({ now }) => now.caption === "exact" && now.crop === "ok" && now.entries === "ok");
    expect(all.map(({ n, now }) => [n, now])).toEqual(all.map(({ n, old }) => [n, old]));
    expect(clean.map(({ n }) => n)).toEqual([37]);
  });
});

describe("loadGoldenSet", () => {
  const verdict: Verdict = { found: true, caption: "prefix", crop: "ok", entries: "ok" };
  const figure = { n: 1, label: "3.2", caption: "A kettle", entries: 1, page: 7, box: [1, 1, 2, 2] };

  function load(change: object) {
    const root = tempDir();
    const figures = [{ ...figure, old: verdict, frozen: verdict, ...change }];
    const books = [{ library: "Kitchen", book: 5, format: "pdf", file: "kettles.pdf", figures }];
    write(root, "set.json", JSON.stringify({ books }));
    return loadGoldenSet(join(root, "set.json"));
  }

  it("takes a Book with no negative pages", () => {
    expect(load({}).books[0]).toMatchObject({ book: 5, negativePages: [] });
  });

  it.each([
    ["a Caption with a ligature", { caption: "Wa\uFB04e" }, "the Caption is not in the normalised form"],
    ["an empty box", { box: [1, 1, 1, 2] }, "the box is empty"],
    [
      "a frozen verdict worse than the Old extraction score",
      { frozen: { ...verdict, caption: "wrong" } },
      "the frozen verdict is worse than the Old extraction score",
    ],
    ["a field it does not know", { boxx: [1, 1, 2, 2] }, "boxx"],
  ])("refuses %s", (_label, change, message) => {
    expect(() => load(change)).toThrow(message);
  });
});

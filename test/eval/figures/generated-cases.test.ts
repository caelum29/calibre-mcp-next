// The generated cases through the real extraction, as the golden set runs: each Figure gives the verdict its case
// names, and a page without a Caption gives no Figure. They need no Book file, so they run in CI.
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

import { findConverters } from "../../../src/adapters/converters/local-text-extractor.js";
import { buildPdf } from "../../fixtures/books/pdf.js";
import { tempDir } from "../../hooks/temp-repo.js";
import { GENERATED_CASES, type DrawnFigure, type GeneratedCase } from "./generated-cases.js";
import { figuresOf } from "./our-extraction.js";
import { NOT_COMPUTED, scoreFigure, scoreNegativePage } from "./score.js";

const { pdftotext, pdfimages } = findConverters(process.env);
const noPoppler = pdftotext === undefined || pdfimages === undefined;

async function extract({ pages, figures }: GeneratedCase) {
  const path = join(tempDir(), "case.pdf");
  writeFileSync(path, await buildPdf({ pages }));
  return figuresOf({ path, pages: new Set(figures.map(({ page }) => page)) });
}

describe.skipIf(noPoppler)("the generated cases (needs poppler)", () => {
  it.each(GENERATED_CASES.map((one) => [one.name, one] as const))("give what is frozen: %s", async (_name, one) => {
    const extracted = await extract(one);
    expect({
      figures: one.figures.map((figure) => [figure.label, scoreFigure(figure, extracted)]),
      pages: (one.without ?? []).map((page) => [page, scoreNegativePage(page, extracted)]),
    }).toEqual({
      figures: one.figures.map(({ label, gives }) => [label, gives]),
      pages: (one.without ?? []).map((page) => [page, "ok"]),
    });
  });
});

/** Whether a verdict has nothing to repair; a crop that is not computed waits for #967. */
const isRight = ({ gives: { caption, crop, entries } }: DrawnFigure): boolean =>
  caption === "exact" && (crop === "ok" || crop === NOT_COMPUTED) && entries === "ok";

describe("a generated case", () => {
  it("says what is missing exactly when its verdict is not right", () => {
    const figures = GENERATED_CASES.flatMap((one) => one.figures);
    expect(figures.filter((figure) => isRight(figure) === (figure.missing !== undefined))).toEqual([]);
  });
});

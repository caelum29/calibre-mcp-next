// The four checks of a Golden figure over made-up entries: every verdict value, and when a verdict is worse.
import { describe, expect, it } from "vitest";

import type { ExtractedFigure } from "./extraction.js";
import type { GoldenFigure, Verdict } from "./golden-set.js";
import { compareVerdicts, scoreFigure } from "./score.js";
import { CROP_VERDICTS, isClean, NOT_COMPUTED } from "./score.js";

const CLEAN: Verdict = { found: true, caption: "exact", crop: "ok", entries: "ok" };
const NOT_FOUND: Verdict = { found: false, caption: "none", crop: "none", entries: "wrong" };

const golden: GoldenFigure = {
  n: 1,
  label: "3.2",
  caption: "A kettle and its lid, drawn to scale.",
  entries: 1,
  page: 7,
  box: [100, 100, 200, 200],
  old: NOT_FOUND,
  frozen: NOT_FOUND,
};
const entry = { label: "3.2", caption: golden.caption, page: 7, box: [100, 100, 200, 200] } satisfies ExtractedFigure;

describe("scoreFigure: found and entries", () => {
  it("is clean when the label, the Caption, the box and the number of entries are right", () => {
    expect(scoreFigure(golden, [entry])).toEqual(CLEAN);
  });

  it("finds nothing, and counts no entry, when the label stands on another page only", () => {
    expect(scoreFigure(golden, [{ ...entry, page: 8 }])).toEqual(NOT_FOUND);
  });

  it("finds nothing when the page has another label only, whose entry still counts", () => {
    expect(scoreFigure(golden, [{ ...entry, label: "3.20" }])).toEqual({ ...NOT_FOUND, entries: "ok" });
  });

  it.each(["3-2", "3–2"])("reads the label %s as 3.2", (label) => {
    expect(scoreFigure(golden, [{ ...entry, label }]).found).toBe(true);
  });

  it("has the wrong entries when the page has one more than expected", () => {
    expect(scoreFigure(golden, [entry, { ...entry, label: "3.3" }])).toEqual({ ...CLEAN, entries: "wrong" });
  });

  it("scores the first of two entries that carry the label", () => {
    const copy = { ...entry, caption: "Another one." };
    expect(scoreFigure(golden, [copy, entry]).caption).toBe("wrong");
  });
});

describe("scoreFigure: the Caption", () => {
  const captionOf = (caption: string) => scoreFigure(golden, [{ ...entry, caption }]).caption;

  it("is exact when only white space differs", () => {
    expect(captionOf(" A kettle and  its lid,\ndrawn to scale. ")).toBe("exact");
  });

  it("is exact when only the composition of a letter differs", () => {
    const accented = { ...golden, caption: "Caf\u00E9" };
    expect(scoreFigure(accented, [{ ...entry, caption: "Cafe\u0301" }]).caption).toBe("exact");
  });

  it.each(["A kettle and its lid,", "A kettle and its…"])("is a prefix when it was cut: %s", (caption) => {
    expect(captionOf(caption)).toBe("prefix");
  });

  it.each([
    ["has other words", "A pot and its lid, drawn to scale."],
    ["runs on past its end", `${golden.caption} The next paragraph.`],
    ["is empty", ""],
    ["is nothing but the mark of a cut", "…"],
  ])("is wrong when it %s", (_label, caption) => {
    expect(captionOf(caption)).toBe("wrong");
  });

  it("is wrong when it holds a ligature, which the server expands", () => {
    const waffle = { ...golden, caption: "Waffle charts" };
    expect(scoreFigure(waffle, [{ ...entry, caption: "Wa\uFB04e charts" }]).caption).toBe("wrong");
  });
});

// the expected box is 100 wide: a box of the same height and top overlaps it by its own width
const cropOf = (right: number) => scoreFigure(golden, [{ ...entry, box: [100, 100, right, 200] }]).crop;

describe("scoreFigure: the crop", () => {
  it.each([
    ["ok", 170, "0.7"],
    ["loose", 169, "0.69"],
    ["loose", 130, "0.3"],
    ["wrong figure", 129, "0.29"],
  ])("is %s for a box that ends at %d, an overlap of %s", (crop, right) => {
    expect(cropOf(right)).toBe(crop);
  });

  it("is the wrong figure for a box beside it on both axes", () => {
    expect(scoreFigure(golden, [{ ...entry, box: [300, 300, 400, 400] }]).crop).toBe("wrong figure");
  });

  it("is none for an entry that has no box", () => {
    expect(scoreFigure(golden, [{ ...entry, box: undefined }])).toEqual({ ...CLEAN, crop: "none" });
  });
});

describe("a crop that is not computed yet", () => {
  const notComputed = scoreFigure(golden, [{ ...entry, box: NOT_COMPUTED }]);

  it("is said of an entry whose kind has no crop yet, and is not clean", () => {
    expect([notComputed, isClean(notComputed)]).toEqual([{ ...CLEAN, crop: "not computed" }, false]);
  });

  it.each(CROP_VERDICTS)("is neither worse nor better than a frozen crop %s", (crop) => {
    expect(compareVerdicts({ ...CLEAN, crop }, notComputed)).toBe("same");
  });

  it("is a lost crop for a Golden figure that one raster shows", () => {
    expect(scoreFigure({ ...golden, raster: true }, [{ ...entry, box: NOT_COMPUTED }]).crop).toBe("none");
  });

  it("leaves the other checks in the comparison", () => {
    const lost = scoreFigure(golden, [{ ...entry, caption: "A pot", box: NOT_COMPUTED }]);
    expect([compareVerdicts(CLEAN, lost), compareVerdicts({ ...CLEAN, caption: "prefix" }, notComputed)]).toEqual([
      "worse",
      "better",
    ]);
  });
});

describe("scoreFigure: an EPUB Figure", () => {
  const { page: _page, box: _box, ...labelled } = golden;
  const epub: GoldenFigure = { ...labelled, document: "OPS/ch3.xhtml", image: "OPS/images/kettle.png" };
  const found = { label: "3-2", caption: golden.caption, document: "OPS/ch3.xhtml", image: "OPS/images/kettle.png" };

  it("is clean when the Caption is paired with the right image file", () => {
    expect(scoreFigure(epub, [found])).toEqual(CLEAN);
  });

  it("has the crop of the wrong figure when it is paired with another image file", () => {
    expect(scoreFigure(epub, [{ ...found, image: "OPS/images/lid.png" }])).toEqual({ ...CLEAN, crop: "wrong figure" });
  });

  it("counts the entries of its document only", () => {
    expect(scoreFigure(epub, [found, { ...found, document: "OPS/ch4.xhtml" }]).entries).toBe("ok");
  });
});

describe("compareVerdicts", () => {
  const MIDDLE: Verdict = { found: true, caption: "prefix", crop: "loose", entries: "ok" };

  it("is the same for equal verdicts", () => {
    expect(compareVerdicts(MIDDLE, { ...MIDDLE })).toBe("same");
  });

  it.each<[string, Partial<Verdict>]>([
    ["is no longer found", { found: false }],
    ["has a wrong Caption", { caption: "wrong" }],
    ["has the crop of another figure", { crop: "wrong figure" }],
    ["lost its crop", { crop: "none" }],
    ["has the wrong entries", { entries: "wrong" }],
    ["gained the Caption and lost the crop", { caption: "exact", crop: "wrong figure" }],
  ])("is worse when the Figure %s", (_label, change) => {
    expect(compareVerdicts(MIDDLE, { ...MIDDLE, ...change })).toBe("worse");
  });

  it.each<[string, Partial<Verdict>]>([
    ["an exact Caption", { caption: "exact" }],
    ["a crop that is ok", { crop: "ok" }],
  ])("is better with %s and nothing lost", (_label, change) => {
    expect(compareVerdicts(MIDDLE, { ...MIDDLE, ...change })).toBe("better");
  });

  it("is better when a Figure is found that was not", () => {
    expect(compareVerdicts(NOT_FOUND, { found: true, caption: "wrong", crop: "none", entries: "wrong" })).toBe(
      "better",
    );
  });
});

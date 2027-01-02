// The limits inside which the layout recovery takes a line for a Caption: how far beside or below its label, how
// wide, how large, and what the text must look like. Every case is the last value taken or the first one refused.

import { describe, expect, it } from "vitest";
import {
  labelOnlyPages,
  type LayoutPage,
  parseBboxLayout,
  recoverCaptionText,
  recoverLabelOnlyCaptions,
} from "../../../src/domain/figures/caption-layout.js";

interface Placed {
  text: string;
  x: [number, number];
  /** Top edge; the label lies between 100 and 110. */
  y: number;
  height?: number;
  block?: number;
}

/** A page with the label `Figure 1.2`, 50 points wide and 10 high, and `placed` around it. */
function pageWith(placed: Placed[], label = "Figure 1.2"): LayoutPage {
  const all: Placed[] = [{ text: label, x: [100, 150], y: 100, block: 0 }, ...placed];
  return {
    lines: all.map(({ text, x: [x0, x1], y, height = 10, block = 1 }) => {
      const box = { x0, x1, y0: y, y1: y + height };
      return { ...box, block, text, words: text.split(" ").map((word) => ({ ...box, text: word })) };
    }),
  };
}

const read = (...placed: Placed[]) => recoverCaptionText(pageWith(placed), "1.2");
const words = (count: number) => Array.from({ length: count }, (_, i) => `Goat${i}`);

describe("the line beside a label", () => {
  const beside: Placed = { text: "Two goats", x: [160, 260], y: 100 };
  it.each<[string, Partial<Placed>, boolean]>([
    ["three label heights away", { x: [180, 260] }, true],
    ["farther than that", { x: [180.1, 260] }, false],
    ["one point into the label", { x: [149, 260] }, true],
    ["deeper in the label", { x: [148.9, 260] }, false],
    ["half a line lower", { y: 105 }, true],
    ["half of its own smaller height lower", { y: 106, height: 8 }, true],
    ["more than half a line lower", { y: 105.1 }, false],
    ["three quarters of the label's height", { height: 7.5 }, true],
    ["smaller than that", { height: 7.4 }, false],
    ["1.3 times the label's height", { height: 13 }, true],
    ["larger than that", { height: 13.1 }, false],
  ])("%s", (_name, change, taken) => {
    expect(read({ ...beside, ...change })).toBe(taken ? "Two goats" : null);
  });

  it.each([
    [0, 1],
    [1, 0],
  ])("is the nearest of two, whichever comes first", (...order) => {
    const two: Placed[] = [
      { text: "Near goat", x: [155, 170], y: 100, block: 1 },
      { text: "Far goat", x: [175, 190], y: 100, block: 2 },
    ];
    expect(read(...order.flatMap((i) => two[i] ?? []))).toBe("Near goat");
  });

  it.each<[string, Partial<Placed>, boolean]>([
    ["three points right of the first line", { x: [163, 300] }, true],
    ["farther right, and wider than the first line", { x: [163.1, 300] }, false],
    ["three points left of it", { x: [157, 300] }, true],
    ["farther left", { x: [156.9, 300] }, false],
    ["farther left, though no wider", { x: [156.9, 260] }, false],
    ["at the label's edge", { x: [103, 300] }, true],
    ["past the label's edge", { x: [103.1, 300] }, false],
    ["inside the first line's width", { x: [200, 263] }, true],
    ["past its right end", { x: [200, 263.1] }, false],
    ["one line height lower", { y: 120 }, true],
    ["lower than that", { y: 120.1 }, false],
    ["one point into the first line", { y: 109 }, true],
    ["higher than that", { y: 108.9 }, false],
    ["of a smaller type", { height: 7.4 }, false],
    ["in another block", { block: 2 }, false],
  ])("continues on a line %s", (_name, change, taken) => {
    const next: Placed = { text: "on ice", x: [160, 260], y: 111, ...change };
    expect(read(beside, next)).toBe(taken ? "Two goats on ice" : "Two goats");
  });

  it("is at most 20 lines long", () => {
    const column = words(25).map((text, i) => ({ text, x: [160, 200] as [number, number], y: 100 + i * 10 }));
    expect(read(...column)).toBe(words(20).join(" "));
  });
});

describe("the column below a label", () => {
  const below: Placed = { text: "Two goats", x: [100, 200], y: 112 };
  it.each<[string, Partial<Placed>, boolean]>([
    ["one label height lower", { y: 120 }, true],
    ["lower than that", { y: 120.1 }, false],
    ["one point into the label", { y: 109 }, true],
    ["higher than that", { y: 108.9 }, false],
    ["three points right of the label's left edge", { x: [103, 200] }, true],
    ["farther right", { x: [103.1, 200] }, false],
    ["three points past the label's right edge", { x: [110, 153] }, true],
    ["farther past it", { x: [110, 153.1] }, false],
    ["3.5 labels wide", { x: [100, 275] }, true],
    ["wider than that", { x: [100, 275.1] }, false],
    ["of a smaller type", { height: 7.4 }, false],
  ])("%s", (_name, change, taken) => {
    expect(read({ ...below, ...change })).toBe(taken ? "Two goats" : null);
  });

  it("starts at the line nearest to the label", () => {
    expect(read({ ...below, text: "Lower goat", y: 118, block: 2 }, { ...below, text: "Upper goat" })).toBe(
      "Upper goat",
    );
  });

  it.each<[string, Partial<Placed>, boolean]>([
    ["at the same edge", {}, true],
    ["at the other edge", { x: [20, 150] }, false],
    ["in another block", { block: 2 }, false],
    ["one line height lower", { y: 132 }, true],
    ["lower than that", { y: 132.1 }, false],
    ["one point into the line before", { y: 121 }, true],
    ["higher than that", { y: 120.9 }, false],
  ])("continues on a line %s", (_name, change, taken) => {
    const next: Placed = { text: "on ice", x: [100, 180], y: 123, ...change };
    expect(read(below, next)).toBe(taken ? "Two goats on ice" : "Two goats");
  });

  it("keeps the edge its narrower lines share", () => {
    const both: Placed = { text: "Two goats", x: [100, 150], y: 112 };
    const right: Placed = { text: "on ice", x: [120, 150], y: 123 };
    expect(read(both, right, { text: "label", x: [100, 130], y: 134 })).toBe("Two goats on ice");
  });

  it("is at most 20 lines long", () => {
    const column = words(25).map((text, i) => ({ text, x: [100, 140] as [number, number], y: 112 + i * 10 }));
    expect(read(...column)).toBe(words(20).join(" "));
  });
});

describe("a full-width line below a label", () => {
  const wide: Placed = { text: "Two goats on ice.", x: [100, 400], y: 112 };
  it.each<[string, Placed[], string | null]>([
    ["is a Caption when it ends a sentence", [wide], "Two goats on ice."],
    ["is none when it does not", [{ ...wide, text: "Two goats on" }], null],
    [
      "may have a second line",
      [
        { ...wide, text: "Two goats" },
        { ...wide, text: "on ice.", y: 123 },
      ],
      "Two goats on ice.",
    ],
    ["has no third line", [wide, { ...wide, y: 123 }, { ...wide, y: 134 }], null],
    ["opens its block", [{ ...wide, y: 60 }, wide], null],
    ["starts within three points of the label", [{ ...wide, x: [103, 400] }], "Two goats on ice."],
    ["starts no farther right", [{ ...wide, x: [103.1, 400] }], null],
    [
      "has its second line within three points of the first",
      [wide, { ...wide, x: [103, 400], y: 123 }],
      "Two goats on ice. Two goats on ice.",
    ],
    ["has it no farther right", [wide, { ...wide, x: [103.1, 400], y: 123 }], null],
    ["has its second line in the same type size", [wide, { ...wide, y: 123, height: 7 }], null],
  ])("%s", (_name, placed, caption) => {
    expect(read(...placed)).toBe(caption);
  });
});

describe("the shape of a recovered Caption", () => {
  it.each([
    ["goats", "goats"],
    ["12, 14", null],
    ["NOTE Goats bite", null],
    ["x = 2", null],
    ["• two goats", null],
    ["Figure 9", null],
    ["\uF076 Two goats", "Two goats"],
  ])("beside the label, %j gives %j", (text, caption) => {
    expect(read({ text, x: [160, 260], y: 100 })).toBe(caption);
  });

  it.each([
    ["two goats", null],
    ["Goats", null],
    ["Goats sleeping 12, 14", null],
    ["Anti-goat", "Anti-goat"],
    ["(a) Two goats", "(a) Two goats"],
  ])("below the label, %j gives %j", (text, caption) => {
    expect(read({ text, x: [100, 200], y: 112 })).toBe(caption);
  });

  it("is cut at 300 characters", () => {
    expect(read({ text: "Goats ".repeat(80).trim(), x: [160, 260], y: 100 })).toMatch(/^(?:Goats ){49}Goats…$/u);
  });
});

describe("the label a Caption is looked up by", () => {
  const caption: Placed = { text: "Two goats", x: [160, 260], y: 100 };
  it.each([
    ["Figure 1.2", true],
    ["Figure 1.2.", true],
    ["Figure 1-2 :", true],
    ["Figure 1.2.:", true],
    ["Figure -2", false],
    ["Рис. 1.2", true],
    ["Рис.1.2", true],
    ["Рис.1.3", false],
    ["Figure 1.3", false],
    ["Table 1.2", false],
    ["in Figure 1.2", false],
    ["Figure", false],
  ])("%s", (label, taken) => {
    expect(recoverCaptionText(pageWith([caption], label), "1.2")).toBe(taken ? "Two goats" : null);
  });

  it.each([
    ["the same text", "Two goats", "Two goats"],
    ["two texts", "Three goats", null],
  ])("printed twice beside %s", (_name, second, expected) => {
    const again: Placed[] = [
      { text: "Figure 1.2", x: [100, 150], y: 300, block: 2 },
      { text: second, x: [160, 260], y: 300, block: 3 },
    ];
    expect(read(caption, ...again)).toBe(expected);
  });
});

describe("the pages of a layout", () => {
  const box = 'xMin="1" yMin="2" xMax="3" yMax="4"';
  it("leaves out lines and words that have no text or no place", () => {
    const html = `<page width="1"><block><line ${box}></line><line ${box}><word ${box}>Two</word><word>lost</word></line>
      <line><word ${box}>lost</word></line></block><block><line ${box}><word ${box}>a &amp; b</word></line></block></page>`;
    const lines = parseBboxLayout(html, new Set([1])).get(1)?.lines ?? [];
    expect(lines.map(({ text, block }) => [text, block])).toEqual([
      ["Two", 0],
      ["a & b", 1],
    ]);
  });

  it("counts from the first page of the run and ends at a page that was cut off", () => {
    const html = '<page width="1"></page><page width="1"></page><page width="1">';
    expect([...parseBboxLayout(html, new Set([7, 8, 9]), 7).keys()]).toEqual([7, 8]);
  });

  it("is asked for once per page with a bare label, in page order", () => {
    const captions = [
      { page: 10, label: "3", text: "" },
      { page: 9, label: "2", text: "" },
      { page: 9, label: "2a", text: "" },
      { page: 4, label: "1", text: "Goats" },
    ];
    expect(labelOnlyPages(captions)).toEqual([9, 10]);
  });

  it("changes no Caption that has its text", () => {
    const captions = [{ page: 1, label: "1.2", text: "Goats" }];
    const layout = new Map([[1, pageWith([{ text: "Two ducks", x: [160, 260], y: 100 }])]]);
    expect(recoverLabelOnlyCaptions(captions, layout)).toEqual(captions);
  });
});

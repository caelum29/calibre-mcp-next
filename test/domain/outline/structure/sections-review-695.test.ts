// #695 review: an offset at an end shared by nested spans (levels 1..3) belongs to the next span only.

import { describe, expect, it } from "vitest";
import type { SectionRange } from "../../../../src/domain/outline/structure/sections.js";
import { sectionPathAt } from "../../../../src/domain/outline/place.js";

interface SpanInit {
  title: string;
  level: number;
  range: [number, number];
  parent: number | null;
}

const span = ({ title, level, range: [charStart, charEnd], parent }: SpanInit) =>
  ({ title, level, charStart, charEnd, parent }) satisfies SectionRange;

describe("sectionPathAt at a shared end, levels 1..3 (#695 review)", () => {
  // Part [0,300) > Chapter [100,300) > Section [200,300) all end at 300, where Next starts.
  const NESTED = [
    span({ title: "Part", level: 1, range: [0, 300], parent: null }),
    span({ title: "Chapter", level: 2, range: [100, 300], parent: 0 }),
    span({ title: "Section", level: 3, range: [200, 300], parent: 1 }),
    span({ title: "Next", level: 1, range: [300, 400], parent: null }),
  ];
  const path = (offset: number) => sectionPathAt(NESTED, offset).map((s) => s.title);

  it("one char before the shared end is in all three spans", () => {
    expect(path(299)).toEqual(["Part", "Chapter", "Section"]);
  });

  it("the shared end itself is only in the next span", () => {
    expect(path(300)).toEqual(["Next"]);
  });
});

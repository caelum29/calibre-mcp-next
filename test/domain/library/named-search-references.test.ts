// Pure seam (#499, ADR-0044): which Saved searches and Virtual libraries name another one in their
// expression, in the forms Calibre 9.21 accepts (#497), so a removal can say what it breaks.
import { describe, expect, it } from "vitest";
import { referencesTo } from "../../../src/domain/library/named-search-references.js";
import { leadsBackTo } from "../../../src/domain/library/named-search-references.js";

const definitions = {
  savedSearches: [
    { name: "Rust", expression: 'tags:"=Rust"' },
    { name: "Fresh Rust", expression: 'search:"=Rust" and search:"=Last 2 years"' },
    { name: "Any case", expression: "search:rust" },
    { name: "Only text", expression: 'title:"search:=Rust"' },
  ],
  virtualLibraries: [
    { name: "Rust", expression: 'tags:"=Systems" or (not search:"=Rust")' },
    { name: "Agent Lab", expression: 'tags:"=Agents"' },
    { name: "Workshop", expression: 'vl:"Rust" and vl:"Agent Lab"' },
    { name: "Nothing", expression: 'vl:""' },
  ],
};

describe("referencesTo", () => {
  it("names the Saved searches and Virtual libraries whose expression names a Saved search", () => {
    expect(referencesTo({ kind: "savedSearches", name: "Rust" }, definitions)).toEqual({
      savedSearches: ["Fresh Rust", "Any case"],
      virtualLibraries: ["Rust"],
    });
  });

  it("names the ones whose expression names a Virtual library", () => {
    expect(referencesTo({ kind: "virtualLibraries", name: "Rust" }, definitions)).toEqual({
      savedSearches: [],
      virtualLibraries: ["Workshop"],
    });
  });

  it("matches a Virtual library's name in its own upper and lower case only, as Calibre does", () => {
    expect(referencesTo({ kind: "virtualLibraries", name: "agent lab" }, definitions)).toEqual({
      savedSearches: [],
      virtualLibraries: [],
    });
  });

  it("leaves out the definition itself, not another kind's of the same name", () => {
    const loop = [{ name: "Loop", expression: 'search:"=Loop"' }];
    expect(
      referencesTo({ kind: "savedSearches", name: "Loop" }, { savedSearches: loop, virtualLibraries: loop }),
    ).toEqual({ savedSearches: [], virtualLibraries: ["Loop"] });
  });
});

describe("leadsBackTo", () => {
  const savedSearches = [
    { name: "A", expression: "tags:a" },
    { name: "B", expression: 'search:"=C"' },
    { name: "C", expression: 'search:"=a" or search:"=B"' },
    { name: "D", expression: "tags:d" },
    { name: "E", expression: 'search:"=F"' },
    { name: "F", expression: 'search:"=E"' },
  ];
  const virtualLibraries = [
    { name: "Shelf", expression: 'tags:x or search:"=A"' },
    { name: "A", expression: "tags:y" },
  ];

  it.each([
    ["names it", 'search:"=A" and tags:x', true],
    ["names one that leads to it, past a loop of others", 'search:"=B"', true],
    ["names one that does not", 'search:"=D"', false],
    ["names a loop of others that never reaches it", 'search:"=E"', false],
    ["names a Virtual library that names it", 'vl:"Shelf"', true],
    ["names a Virtual library of the same name", 'vl:"A"', false],
    ["names none", "tags:x", false],
  ])("is for an expression that %s: %s → %s", (_, expression, leads) => {
    expect(leadsBackTo("A", expression, { savedSearches, virtualLibraries })).toBe(leads);
  });
});

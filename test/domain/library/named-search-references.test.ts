// Pure seam (#499, ADR-0044): which Saved searches and Virtual libraries name another one in their
// expression, in the forms Calibre 9.21 accepts (#497), so a removal can say what it breaks.
import { describe, expect, it } from "vitest";
import { referencesTo } from "../../../src/domain/library/named-search-references.js";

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

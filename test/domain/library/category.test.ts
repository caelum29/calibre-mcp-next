// Domain seam (#182): which Category a call names, as a table, and the Categories a Library can browse:
// Calibre's list with `formats`, which `/ajax/categories` leaves out.
import { describe, expect, it } from "vitest";
import { browsableCategories, chooseCategory, type Category } from "../../../src/domain/library/category.js";

/** The Test library's Categories as `/ajax/categories` lists them (#177 recording). */
const LISTED: Category[] = [
  { key: "authors", name: "Authors" },
  { key: "languages", name: "Languages" },
  { key: "publisher", name: "Publisher" },
  { key: "rating", name: "Rating" },
  { key: "series", name: "Series" },
  { key: "#shelf", name: "Shelf" },
  { key: "tags", name: "Tags" },
];

const FORMATS: Category = { key: "formats", name: "Formats" };
const SHELF: Category = { key: "#shelf", name: "Shelf" };

describe("browsableCategories", () => {
  it("adds formats to what Calibre lists, at the end", () => {
    expect(browsableCategories(LISTED)).toEqual([...LISTED, FORMATS]);
  });

  it("keeps formats once when Calibre lists it", () => {
    expect(browsableCategories([FORMATS, SHELF])).toEqual([FORMATS, SHELF]);
  });
});

describe("chooseCategory", () => {
  const categories = browsableCategories(LISTED);

  it.each<[string, string | undefined]>([
    ["tags", "tags"],
    ["Tags", "tags"],
    ["TAGS", "tags"],
    ["#shelf", "#shelf"],
    ["#SHELF", "#shelf"],
    ["Shelf", "#shelf"],
    ["shelf", "#shelf"],
    ["formats", "formats"],
    ["Formats", "formats"],
    ["  Authors ", "authors"],
    ["genres", undefined],
    ["tag", undefined],
    ["", undefined],
    ["#", undefined],
  ])("%j names %s", (requested, key) => {
    expect(chooseCategory(categories, requested)?.key).toBe(key);
  });

  it("prefers a lookup name over another Category's display name that spells the same", () => {
    // a custom column named "Tags" whose lookup name is #mytags
    const clash: Category[] = [
      { key: "#mytags", name: "Tags" },
      { key: "tags", name: "Labels" },
    ];
    expect(chooseCategory(clash, "tags")).toEqual({ key: "tags", name: "Labels" });
  });
});

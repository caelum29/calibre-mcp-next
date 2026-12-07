// Pure seam (#392): the Sort parser, and the Fields Calibre is asked to sort a parsed Sort by.
import { describe, expect, it } from "vitest";
import { describeInvalidSort, parseSort, sortTerms } from "../../../src/domain/book/sort.js";

const asc = (field: string) => ({ field, descending: false });
const desc = (field: string) => ({ field, descending: true });

describe("parseSort", () => {
  it.each([
    ["title", "title"],
    ["newest", "newest"],
    ["-pubdate", "-pubdate"],
    ["series,-rating", "series,-rating"],
    ["#shelf,title", "#shelf,title"],
    [" -pubdate , title ", "-pubdate,title"],
    ["- pubdate", "-pubdate"],
    ["a,b,c", "a,b,c"],
  ])("reads %j as the Sort %j", (text, parsed) => {
    expect(parseSort(text)).toEqual({ ok: true, value: parsed });
  });

  it.each(["", " ", "-", "pubdate,", ",title", "a,,b", "- ,title"])(
    "refuses %j as a Sort with an empty Field",
    (text) => {
      expect(parseSort(text)).toEqual({
        ok: false,
        error: { code: "invalid_input", reason: "empty_field", sort: text },
      });
    },
  );

  it("refuses a fourth Field", () => {
    expect(parseSort("a,b,c,d")).toEqual({
      ok: false,
      error: { code: "invalid_input", reason: "too_many_fields", sort: "a,b,c,d" },
    });
  });
});

describe("sortTerms", () => {
  it("sorts the shortcuts as #179 did: title alone, newest by date added with no tie-break", () => {
    expect(sortTerms("title")).toEqual([asc("title")]);
    expect(sortTerms("newest")).toEqual([desc("timestamp")]);
  });

  it("lists ties by title when the Sort does not name it", () => {
    expect(sortTerms("-pubdate")).toEqual([desc("pubdate"), asc("title")]);
    expect(sortTerms("series,-rating")).toEqual([asc("series"), desc("rating"), asc("title")]);
    expect(sortTerms("-timestamp")).toEqual([desc("timestamp"), asc("title")]);
  });

  it("adds no tie-break to a Sort that names title, in any case or order", () => {
    expect(sortTerms("#shelf,-title")).toEqual([asc("#shelf"), desc("title")]);
    expect(sortTerms("Title,-rating")).toEqual([asc("Title"), desc("rating")]);
  });
});

describe("describeInvalidSort", () => {
  it("names the standard Fields and how a custom column is written for an unknown Field", () => {
    const text = describeInvalidSort({ code: "invalid_input", reason: "unknown_field", sort: "-published" });
    expect(text).toMatch(/^Calibre cannot sort by "-published"/);
    expect(text).toContain("pubdate");
    expect(text).toContain("A custom column is written #name, as calibre_list_libraries lists them.");
  });

  it("shows how to write a Sort for an empty Field and for too many", () => {
    expect(describeInvalidSort({ code: "invalid_input", reason: "empty_field", sort: "a,,b" })).toMatch(
      /^The sort "a,,b" has an empty Field\..*"-pubdate"/,
    );
    expect(describeInvalidSort({ code: "invalid_input", reason: "too_many_fields", sort: "a,b,c,d" })).toMatch(
      /^The sort "a,b,c,d" names more than 3 Fields\./,
    );
  });
});

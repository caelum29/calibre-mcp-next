// The display table (#429): how a value that is there shows, one row per Calibre datatype, read by
// calibre_get_book's Field lines and calibre_find_books' sort key alike.
import { describe, expect, it } from "vitest";
import { CALIBRE_DATATYPES, isShown, shownValue, wireValue } from "../../../src/domain/book/field-display.js";

describe("shownValue, one row per Calibre datatype", () => {
  it.each([
    { datatype: "text", value: "Detective shelf", text: "Detective shelf" },
    { datatype: "text", value: ["to read", "fiction"], text: "to read, fiction" },
    { datatype: "enumeration", value: "to read", text: "to read" },
    { datatype: "composite", value: "Pride and Prejudice (reading)", text: "Pride and Prejudice (reading)" },
    { datatype: "int", value: 307, text: "307" },
    { datatype: "int", value: 0, text: "0" },
    { datatype: "float", value: 9.99, text: "9.99" },
    { datatype: "bool", value: true, text: "yes" },
    { datatype: "bool", value: false, text: "no" },
    { datatype: "rating", value: 4.5, text: "4.5 of 5 stars" },
    { datatype: "series", value: "Classics", index: 2, text: "Classics [2]" },
    { datatype: "series", value: "Discworld", index: 1.5, text: "Discworld [1.5]" },
    { datatype: "series", value: "Discworld", text: "Discworld" },
  ])("shows a $datatype value $value as $text and carries Calibre's value", ({ datatype, value, index, text }) => {
    expect(shownValue(datatype, value, index)).toEqual({ text, value });
  });

  it("shows a date the human set as that day, and carries the day", () => {
    expect(shownValue("datetime", "2026-02-28T22:00:00+00:00")).toEqual({ text: "2026-03-01", value: "2026-03-01" });
  });

  it("counts a rating of 0 stars as empty: Calibre keeps an unrated Book's rating as 0", () => {
    expect(shownValue("rating", 0)).toBeNull();
  });

  it.each([null, "", []])("counts %j as empty", (value) => {
    expect(shownValue("text", value)).toBeNull();
  });

  it("shows nothing of a long-text value", () => {
    expect(shownValue("comments", "Read <b>twice</b>")).toBeNull();
  });

  it("shows a datatype it does not know as Calibre's value", () => {
    expect(shownValue("geo", "50.45,30.52")).toEqual({ text: "50.45,30.52", value: "50.45,30.52" });
    expect(shownValue("geo", 7)).toEqual({ text: "7", value: 7 });
  });
});

describe("isShown", () => {
  it("never shows a long-text column: its value is untrusted HTML", () => {
    expect(isShown("comments")).toBe(false);
  });

  it.each(CALIBRE_DATATYPES.filter((datatype) => datatype !== "comments"))("shows a %s column", (datatype) => {
    expect(isShown(datatype)).toBe(true);
  });

  it("shows a datatype it does not know", () => {
    expect(isShown("geo")).toBe(true);
  });
});

describe("wireValue, what a structured result carries", () => {
  it("carries a date the human set as that day", () => {
    expect(wireValue("datetime", "2026-02-28T22:00:00+00:00")).toBe("2026-03-01");
  });

  it("carries other values as Calibre holds them", () => {
    expect(wireValue("series", "Classics", 2)).toBe("Classics");
    expect(wireValue("rating", 3)).toBe(3);
  });

  it("carries a rating of 0 stars as null: it means none", () => {
    expect(wireValue("rating", 0)).toBeNull();
  });

  it.each([null, "", []])("carries an empty value %j in Calibre's form", (value) => {
    expect(wireValue("composite", value)).toEqual(value);
  });
});

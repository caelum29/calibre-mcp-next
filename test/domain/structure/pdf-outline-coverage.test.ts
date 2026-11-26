// Characterization of pdf-outline.ts edge branches: entity decoding, tolerant XML parsing,
// dense-outline limits and page-mapping rejections. Pins current behaviour.
import { describe, expect, it } from "vitest";
import {
  decodeEntities,
  findTitleLine,
  outlineChapters,
  parsePdfOutlineXml,
  selectChapterEntries,
} from "../../../src/domain/structure/pdf-outline.js";

describe("decodeEntities", () => {
  it("keeps invalid or unknown entities and decodes valid ones", () => {
    expect(decodeEntities("&#0; &#x110000; &foo; &#65; &#x41; &AMP; &#xZZ;")).toBe(
      "&#0; &#x110000; &foo; A A & &#xZZ;",
    );
  });
});

describe("parsePdfOutlineXml edge cases", () => {
  it("handles missing and zero pages, blank titles, empty subtrees and items outside the outline", () => {
    const xml =
      '<outline><item page="0">Z</item><item>NoPage</item><item page="3"> </item>' +
      '<item page="2">T &amp; U<b>x</b></item><outline/><item page="4">Q</item></outline><item page="1">outside</item>';
    expect(parsePdfOutlineXml(xml)).toEqual([
      { title: "Z", page: null, level: 1 },
      { title: "NoPage", page: null, level: 1 },
      { title: "T & Ux", page: 2, level: 1 },
      { title: "Q", page: 4, level: 1 },
    ]);
  });
});

describe("findTitleLine", () => {
  it("returns null for a title without letters or digits", () => {
    expect(findTitleLine("abc\ndef", { start: 0, end: 7 }, "!!!")).toBeNull();
  });
});

describe("selectChapterEntries", () => {
  it("accepts any count up to the cap when the page count is unknown", () => {
    const entries = [
      { title: "1 A", page: 1, level: 1 },
      { title: "2 B", page: 2, level: 1 },
    ];
    expect(selectChapterEntries(entries, 0)).toEqual(entries);
  });
  it("rejects when fewer than two entries have pages", () => {
    const entries = [
      { title: "1 A", page: 1, level: 1 },
      { title: "2 B", page: null, level: 1 },
    ];
    expect(selectChapterEntries(entries, 10)).toBeNull();
  });
});

describe("outlineChapters rejections", () => {
  it("returns null when text has no page breaks", () => {
    const entries = [
      { title: "1 A", page: 1, level: 1 },
      { title: "2 B", page: 2, level: 1 },
    ];
    expect(outlineChapters("no breaks", entries)).toBeNull();
  });
  it("returns null when a bookmark past the last page leaves fewer than two spans", () => {
    const entries = [
      { title: "1 A", page: 1, level: 1 },
      { title: "2 B", page: 9, level: 1 },
    ];
    expect(outlineChapters("a\fb\fc\fd", entries)).toBeNull();
  });
  it("returns null when the picked outline is too dense for the page count", () => {
    const entries = [
      { title: "1 A", page: 1, level: 1 },
      { title: "2 B", page: 9, level: 1 },
      { title: "3 C", page: 3, level: 1 },
    ];
    expect(outlineChapters("a\fb\fc", entries)).toBeNull();
  });
});

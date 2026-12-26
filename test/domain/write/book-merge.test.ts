// The plan of a Book merge (#493, ADR-0043): what moves to the Target Book and in which order it is
// written. The Field rules are what Calibre 9.21's own merge was seen to do on a throwaway library
// (docs/research/write-path.md, section 9).
import { describe, expect, it } from "vitest";
import { MAX_SOURCE_BOOKS, mergeCallOf, mergePlan, mergeSteps } from "../../../src/domain/write/book-merge.js";
import { aBook } from "../../fakes/builders.js";

type Over = Parameters<typeof aBook>[0];
const target = (over: Over = {}) => aBook({ id: 327, title: "Emma", authors: ["Jane Austen"], formats: [], ...over });
const source = (id: number, over: Over = {}) => target({ id, ...over });

/** The Field changes of merging `sources` into `into`. */
const changesOf = (into: ReturnType<typeof target>, ...sources: ReturnType<typeof target>[]) =>
  mergePlan(into, sources, null).changes;

describe("mergeCallOf", () => {
  it("names each Source Book once, in the order given", () => {
    expect(mergeCallOf(327, [1429, 12, 1429])).toEqual({ ok: true, value: { targetId: 327, sourceIds: [1429, 12] } });
  });

  it("refuses a call without Source Books", () => {
    expect(mergeCallOf(327, [])).toEqual({ ok: false, error: { code: "invalid_input", reason: "no_sources" } });
  });

  it("refuses a Target Book named as its own Source Book", () => {
    expect(mergeCallOf(327, [1429, 327])).toEqual({
      ok: false,
      error: { code: "invalid_input", reason: "target_in_sources", targetId: 327 },
    });
  });

  it("takes 10 Source Books and refuses 11, a repeated one counted once", () => {
    const ten = Array.from({ length: 10 }, (_, i) => i + 1);
    expect(MAX_SOURCE_BOOKS).toBe(10);
    expect(mergeCallOf(327, [...ten, 1]).ok).toBe(true);
    expect(mergeCallOf(327, [...ten, 11])).toEqual({
      ok: false,
      error: { code: "invalid_input", reason: "too_many_sources", count: 11, max: 10 },
    });
  });
});

describe("mergePlan: Formats", () => {
  it("gives each Format's size, where Calibre gives one", () => {
    const into = target({ formats: ["PDF"] });
    const from = { ...source(1429, { formats: ["PDF", "EPUB", "MOBI"] }) };
    const formatSizes = [
      { format: "PDF", size: 2_401_424 },
      { format: "EPUB", size: 145_996 },
    ];
    expect(mergePlan(into, [{ ...from, formatSizes }], null).formats).toEqual([
      { format: "PDF", sourceId: 1429, action: "dropped", size: 2_401_424 },
      { format: "EPUB", sourceId: 1429, action: "moves", size: 145_996 },
      { format: "MOBI", sourceId: 1429, action: "moves" },
    ]);
  });
});

describe("mergePlan: a Book whose read lists no Formats", () => {
  it("reads it as a Book without Formats", () => {
    const { formats: _formats, ...bare } = source(1429);
    expect(mergePlan(target(), [bare, source(1500, { formats: ["EPUB"] })], null).formats).toEqual([
      { format: "EPUB", sourceId: 1500, action: "moves" },
    ]);
  });
});

describe("mergePlan: Fields, as Calibre's own merge fills them", () => {
  it("reads Calibre's title for a Book without one, Unknown, as empty", () => {
    expect(changesOf(target({ title: "Unknown" }), source(1, { title: "Unknown" }), source(2))).toEqual({
      title: "Emma",
    });
  });

  it("reads a blank title as empty, and authors as filled when one of them is a person", () => {
    expect(changesOf(target({ title: " " }), source(1))).toEqual({ title: "Emma" });
    expect(changesOf(target({ authors: ["Unknown", "Anne"] }), source(1))).toEqual({});
  });

  it("takes an identifier type two Source Books have from the first one", () => {
    const into = target({ identifiers: { isbn: "111" } });
    const first = source(1, { identifiers: { isbn: "222", doi: "d1" } });
    const second = source(2, { identifiers: { doi: "d2", goodreads: "g" } });
    expect(changesOf(into, first, second)).toEqual({ identifiers: { isbn: "111", doi: "d1", goodreads: "g" } });
  });

  // ADR-0033: this server writes an ISBN as ISBN-13, and leaves the ones the Library holds alone
  it("writes a Source Book's ISBN-10 as ISBN-13 and leaves the Target Book's own as it is", () => {
    const isbn10 = { isbn: "0141439513" };
    expect(changesOf(target(), source(1, { identifiers: isbn10 }))).toEqual({
      identifiers: { isbn: "9780141439518" },
    });
    expect(changesOf(target({ identifiers: isbn10 }), source(1, { identifiers: { doi: "d1" } }))).toEqual({
      identifiers: { isbn: "0141439513", doi: "d1" },
    });
  });

  // A stored midnight is another UTC day east of UTC, and set-fields moves a 1st and a month's last day
  it("fills the published date with the day the Source Book shows", () => {
    expect(changesOf(target(), source(1, { published: "2018-12-30T22:00:00+00:00" }))).toEqual({
      pubdate: "2018-12-31",
    });
  });

  it("joins Comments two Source Books share only once", () => {
    const texts = ["<p>one</p>", "<p>two</p>", "<p>two</p>"].map((comments, i) => source(i + 1, { comments }));
    expect(changesOf(target(), ...texts)).toEqual({ comments: "<p>one</p>\n\n<p>two</p>" });
  });

  // A merge that stopped before the trash left them there, and its re-run must not add them again (ADR-0043)
  it("adds no Comments the Target Book's already hold", () => {
    const merged = "<p>mine</p>\n\n<p>theirs</p>\n\n<p>last</p>";
    const theirs = source(1, { comments: "<p>theirs</p>\n" });
    expect(changesOf(target({ comments: merged }), theirs)).toEqual({});
  });

  it("adds Comments that are only words inside the Target Book's", () => {
    const into = target({ comments: "<p>Not recommended.</p>" });
    expect(changesOf(into, source(1, { comments: "recommended" }))).toEqual({
      comments: "<p>Not recommended.</p>\n\nrecommended",
    });
  });

  // Calibre strips the ends of the Comments it stores
  it("reads the last of the Target Book's Comments as held whatever line break ended them", () => {
    const into = target({ comments: "<p>mine</p>\n\n<p>last</p>" });
    expect(changesOf(into, source(1, { comments: "<p>last</p>\n" }))).toEqual({});
  });

  it("adds nothing for a Source Book without Comments or with blank ones", () => {
    const blank = [source(1), source(2, { comments: " " })];
    expect(changesOf(target({ comments: "<p>mine</p>" }), ...blank)).toEqual({});
  });

  it("joins Comments that differ only in the line break at their end once", () => {
    const texts = ["<p>one</p>\n", "<p>one</p>"].map((comments, i) => source(i + 1, { comments }));
    expect(changesOf(target(), ...texts)).toEqual({ comments: "<p>one</p>\n" });
  });

  it("leaves languages as the Target Book has them, none included", () => {
    expect(changesOf(target({ languages: [] }), source(1, { languages: ["fra"] }))).toEqual({});
  });
});

describe("mergeSteps", () => {
  it("adds each Format that moves, then writes the Fields with the cover, then sends the Source Books to the trash", () => {
    const into = target({ formats: ["PDF"] });
    const sources = [source(1, { formats: ["PDF", "EPUB"], publisher: "P" }), source(2, { formats: ["MOBI"] })];
    expect(mergeSteps(mergePlan(into, sources, 2))).toEqual([
      { step: "format", format: "EPUB", sourceId: 1 },
      { step: "format", format: "MOBI", sourceId: 2 },
      { step: "fields", changes: { publisher: "P" }, coverFrom: 2 },
      { step: "trash", bookIds: [1, 2] },
    ]);
  });

  it("writes the Fields alone when no cover moves", () => {
    expect(mergeSteps(mergePlan(target(), [source(1, { publisher: "P" })], null))).toEqual([
      { step: "fields", changes: { publisher: "P" }, coverFrom: null },
      { step: "trash", bookIds: [1] },
    ]);
  });

  it("writes the cover alone when no Field changes, and nothing but the trash when nothing moves", () => {
    expect(mergeSteps(mergePlan(target(), [source(1)], 1))).toEqual([
      { step: "fields", changes: {}, coverFrom: 1 },
      { step: "trash", bookIds: [1] },
    ]);
    expect(mergeSteps(mergePlan(target(), [source(1)], null))).toEqual([{ step: "trash", bookIds: [1] }]);
  });
});

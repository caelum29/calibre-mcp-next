// What the contract recordings cannot show of the fake's Duplicate searches: the Test library holds no
// title with a quote, a backslash or an accent, and which other expressions the fake leaves alone (#802).
import { describe, expect, it } from "vitest";
import { exactTitleQuery } from "../../../src/domain/book/duplicate-check.js";
import { aBook } from "../builders.js";
import { duplicateSearchIds } from "./duplicate-search.js";

const books = [aBook({ id: 1, title: String.raw`The "Élan" \ Method` }), aBook({ id: 2, title: "C" })];

describe("duplicateSearchIds", () => {
  it("reads the escapes exactTitleQuery writes and ignores case and accents", () => {
    expect(duplicateSearchIds(books, exactTitleQuery(String.raw`the "elan" \ method`) ?? "")).toEqual([1]);
  });

  it.each([
    'title:"=C"',
    'title:"C" and tags:x',
    "title:nosuchbook",
    "identifiers:isbn:1 or tags:x",
    "identifiers:isbn:true",
    "",
  ])("leaves %s to the rest of the fake", (query) => {
    expect(duplicateSearchIds(books, query)).toBeUndefined();
  });
});

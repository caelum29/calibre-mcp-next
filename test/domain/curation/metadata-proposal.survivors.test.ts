// Edge cases of the lookup's domain rules the Old server's tests do not cover (#461): blank values, values with no letters
// to compare, an ISBN of only white space, and the fields a proposal lists beside its changes.
import { describe, expect, it } from "vitest";
import { isUsableTitle } from "../../../src/domain/book/filename-guess.js";
import { isUnknownAuthor, normalizeAuthors, splitAuthorString } from "../../../src/domain/curation/authors.js";
import { deSluggedTitleKey, isbnKey, usableTitleKey, withKeyIsbn } from "../../../src/domain/curation/lookup-key.js";
import { foundMetadata } from "../../../src/domain/curation/lookup-report.js";
import { buildProposal, type ProposedBook } from "../../../src/domain/curation/metadata-proposal.js";
import { titlesAgree } from "../../../src/domain/curation/title-agreement.js";

const book = (over: Partial<ProposedBook> = {}): ProposedBook => ({
  title: "x",
  authors: [],
  identifiers: {},
  ...over,
});

describe("buildProposal, edge cases", () => {
  it.each(["", "   "])("proposes a title for the blank title %j as missing", (title) => {
    expect(buildProposal(book({ title }), { title: "Dune" }).fields).toEqual([
      { field: "title", current: undefined, proposed: "Dune", reason: "missing" },
    ]);
  });

  it("proposes authors for a Book without any as missing, and names the ones it replaces", () => {
    const found = { authors: ["Paul Graham"] };
    expect(buildProposal(book(), found).fields).toMatchObject([
      { field: "authors", current: undefined, reason: "missing" },
    ]);
    expect(buildProposal(book({ authors: [" Unknown "] }), found).fields).toMatchObject([
      { field: "authors", current: [" Unknown "], reason: "weak" },
    ]);
  });

  it("keeps a slug with underscores weak: it is replaced", () => {
    // looksLikeRawFilename does not flag it; the lookup de-slugs it all the same
    expect(
      buildProposal(book({ title: "domain_driven_design_distilled" }), { title: "DDD Distilled" }).changes,
    ).toEqual({
      title: "DDD Distilled",
    });
  });

  it("proposes a publisher that names no one, such as a semicolon", () => {
    expect(buildProposal(book(), { publisher: ";" }).changes).toEqual({ publisher: ";" });
  });

  it("adds an ISBN over a stored one of only white space", () => {
    expect(
      buildProposal(book({ identifiers: { isbn: "  " } }), { identifiers: { isbn: "9780306406157" } }).changes,
    ).toEqual({ identifiers: { isbn: "9780306406157" } });
  });
});

describe("buildProposal, a value too long to go into calibre_update_book without a fence", () => {
  const long = "x".repeat(201);

  it("is not proposed, and a warning says so; one of 200 characters is", () => {
    const found = {
      title: long,
      authors: ["Ann Lee", long],
      publisher: "x".repeat(200),
      series: { name: long, index: 3 },
    };
    expect(buildProposal(book({ title: "" }), found)).toMatchObject({
      changes: { publisher: "x".repeat(200) },
      fields: [{ field: "publisher" }],
      warnings: [
        "title: the value found is over 200 characters long, so it is not proposed",
        "authors: the value found is over 200 characters long, so it is not proposed",
        "series: the value found is over 200 characters long, so it is not proposed",
      ],
    });
  });

  it("is cut in the warning that quotes it", () => {
    const [warning] = buildProposal(book({ title: "Dune" }), { title: `Cooking\n${long}` }).warnings;
    expect(warning).toContain(`but the lookup found "Cooking ${"x".repeat(191)}…"`);
  });
});

describe("author strings, edge cases", () => {
  it("drops every trailing semicolon and the space before it, and no other", () => {
    expect(splitAuthorString("Paul Graham ;;")).toEqual(["Paul Graham"]);
    expect(splitAuthorString("Graham; Paul")).toEqual(["Graham; Paul"]);
  });

  it("gives nothing for a value of only separators", () => {
    expect(normalizeAuthors([";", " , "])).toEqual([]);
  });

  it("knows the placeholders in any case", () => {
    expect([" UNKNOWN ", "Unknown Author", "", "Ann Unknown"].map((name) => isUnknownAuthor(name))).toEqual([
      true,
      true,
      true,
      false,
    ]);
  });
});

describe("titles, edge cases", () => {
  it("treats a run of punctuation as one gap, not as an empty word both titles share", () => {
    // "-- " would give an empty word each time; two empty words must not count as shared
    expect(titlesAgree("Python -- Testing", "Ruby -- Cooking")).toBe(false);
  });

  it("agrees on exactly two shared words and compares the shorter title with the longer either way", () => {
    expect(titlesAgree("Clean Agile Teams", "Clean Agile Offices")).toBe(true);
    expect(titlesAgree("Refactoring Databases", "Refactoring")).toBe(true);
  });

  it("looks up by a title of three letters, and trims it before it counts them", () => {
    expect([isUsableTitle("SQL"), isUsableTitle(" C ")]).toEqual([true, false]);
  });
});

describe("the title key, edge cases", () => {
  it("asks without an author when the Book has no real one, a source's placeholder included", () => {
    const dune = { title: "Dune", authors: ["Unknown Author"], identifiers: {} };
    expect(usableTitleKey(dune)).toEqual({ by: "title", name: "title:Dune", query: { title: "Dune" }, warnings: [] });
  });

  it("is the title itself, with nothing to warn of, when it is a real one", () => {
    const dune = { title: "Dune", authors: ["Frank Herbert"], identifiers: {} };
    expect(deSluggedTitleKey(dune)).toEqual(usableTitleKey(dune));
  });
});

describe("withKeyIsbn", () => {
  const key = isbnKey("9780306406157");

  it("adds the ISBN the Book was found by only when the sources gave none", () => {
    expect(withKeyIsbn({ title: "Dune" }, key).identifiers).toEqual({ isbn: "9780306406157" });
    const other = { title: "Dune", identifiers: { isbn: "9780132350884", google: "g1" } };
    expect(withKeyIsbn(other, key)).toEqual(other);
  });
});

describe("foundMetadata", () => {
  it("says a result without authors, title or ids has none", () => {
    expect(foundMetadata({ publisher: "Ace" })).toEqual({ title: null, authors: [], sourceIds: {} });
  });
});

// What the mutation run of #461 showed the ported tests left open: blank values, values with no letters
// to compare, an ISBN of only white space, and the fields a proposal lists beside its changes.
import { describe, expect, it } from "vitest";
import { isUsableTitle } from "../../../src/domain/book/filename-guess.js";
import { isUnknownAuthor, normalizeAuthors, splitAuthorString } from "../../../src/domain/curation/authors.js";
import { deSluggedTitleKey, usableTitleKey } from "../../../src/domain/curation/lookup-key.js";
import { foundMetadata } from "../../../src/domain/curation/lookup-report.js";
import { buildProposal, type ProposedBook } from "../../../src/domain/curation/metadata-proposal.js";
import { titlesAgree } from "../../../src/domain/curation/title-agreement.js";

const book = (over: Partial<ProposedBook> = {}): ProposedBook => ({
  title: "x",
  authors: [],
  identifiers: {},
  ...over,
});

describe("buildProposal, what the ported tests left open", () => {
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

describe("author strings, what the ported tests left open", () => {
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

describe("titles, what the ported tests left open", () => {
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

describe("the title key, what the first tests left open", () => {
  it("asks without an author when the Book has no real one, a source's placeholder included", () => {
    const dune = { title: "Dune", authors: ["Unknown Author"], identifiers: {} };
    expect(usableTitleKey(dune)).toEqual({ by: "title", name: "title:Dune", query: { title: "Dune" }, warnings: [] });
  });

  it("is the title itself, with nothing to warn of, when it is a real one", () => {
    const dune = { title: "Dune", authors: ["Frank Herbert"], identifiers: {} };
    expect(deSluggedTitleKey(dune)).toEqual(usableTitleKey(dune));
  });
});

describe("foundMetadata", () => {
  it("says a result without authors, title or ids has none", () => {
    expect(foundMetadata({ publisher: "Ace" })).toEqual({ title: null, authors: [], sourceIds: {} });
  });
});

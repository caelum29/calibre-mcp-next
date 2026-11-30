// The Old server's identifier-merge cases (test/tools/identifiers-merge-563.test.ts and
// identifiers-merge-case-563.test.ts, ADR-0017) at the domain function they exercised: listed
// schemes are set, unlisted ones stay, null removes one, scheme names are case-insensitive (#563).
import { describe, it, expect } from "vitest";
import { mergeIdentifierChanges } from "../../../src/domain/write/merge-identifiers.js";

const URL = "http://www.gutenberg.org/5768";
const ISBN = "9780132350884";

describe("mergeIdentifierChanges (#563)", () => {
  it("keeps an unlisted scheme (the url-dropped repro)", () => {
    expect(mergeIdentifierChanges({ identifiers: { url: URL } }, { identifiers: { isbn: ISBN } })).toEqual({
      identifiers: { url: URL, isbn: ISBN },
    });
  });

  it("replaces a listed scheme's value in place", () => {
    const merged = mergeIdentifierChanges(
      { identifiers: { isbn: "0000000000", url: URL } },
      { identifiers: { isbn: ISBN } },
    );
    expect(Object.entries(merged["identifiers"] ?? {})).toEqual([
      ["isbn", ISBN],
      ["url", URL],
    ]);
  });

  it("removes a scheme given null and keeps the rest", () => {
    expect(mergeIdentifierChanges({ identifiers: { url: URL, isbn: ISBN } }, { identifiers: { isbn: null } })).toEqual({
      identifiers: { url: URL },
    });
  });

  it("clears identifiers when null removes the last scheme", () => {
    expect(mergeIdentifierChanges({ identifiers: { url: URL } }, { identifiers: { url: null } })).toEqual({
      identifiers: {},
    });
  });

  it("still replaces other fields (tags)", () => {
    expect(mergeIdentifierChanges({ identifiers: { url: URL } }, { tags: ["new"] })).toEqual({ tags: ["new"] });
  });

  it("sets the existing lowercase scheme from an uppercase name", () => {
    const ids = { isbn: "old", url: "u", amazon: "a" };
    expect(mergeIdentifierChanges({ identifiers: ids }, { identifiers: { ISBN: "x" } })).toEqual({
      identifiers: { isbn: "x", url: "u", amazon: "a" },
    });
  });

  it("removes the existing lowercase scheme from an uppercase null", () => {
    const ids = { isbn: "old", url: "u", amazon: "a" };
    expect(mergeIdentifierChanges({ identifiers: ids }, { identifiers: { ISBN: null } })).toEqual({
      identifiers: { url: "u", amazon: "a" },
    });
  });
  it("passes a null identifiers change through untouched, for the field validator", () => {
    expect(mergeIdentifierChanges({ identifiers: { url: URL } }, { identifiers: null })).toEqual({ identifiers: null });
  });
});

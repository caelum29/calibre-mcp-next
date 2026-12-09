// The Old server's author-rule and author-sort tests, ported as characterization (ADR-0017, #458).
import { describe, expect, it } from "vitest";
import { authorSuspectReason, authorToAuthorSort } from "../../../src/domain/curation/authors.js";

describe("authorSuspectReason (#201)", () => {
  it("flags a comma (glued people or 'Last, First')", () => {
    expect(authorSuspectReason("Jez Humble, Joanne Molesky")).toBe("comma");
  });

  it("flags a value without any letters (a year from the filename)", () => {
    expect(authorSuspectReason("2007")).toBe("no-letters");
  });

  it("flags a semicolon", () => {
    expect(authorSuspectReason("PRESSMAN;")).toBe("semicolon");
  });

  it("accepts an ordinary name, including non-Latin letters and particles", () => {
    expect([authorSuspectReason("André van der Hoek"), authorSuspectReason("Лев Толстой")]).toEqual([
      undefined,
      undefined,
    ]);
  });
});

describe("authorToAuthorSort", () => {
  it("flips First Last to Last, First", () => {
    expect(authorToAuthorSort("Steve Klabnik")).toBe("Klabnik, Steve");
  });

  it("returns a name that already has a comma unchanged", () => {
    expect(authorToAuthorSort("Klabnik, Steve")).toBe("Klabnik, Steve");
  });

  it("returns a single token unchanged", () => {
    expect(authorToAuthorSort("Aristotle")).toBe("Aristotle");
  });

  it("keeps a trailing suffix after the surname", () => {
    expect(authorToAuthorSort("Ralph Johnson Jr")).toBe("Johnson, Ralph Jr");
  });

  it("handles multi-word given names", () => {
    expect(authorToAuthorSort("John Ronald Reuel Tolkien")).toBe("Tolkien, John Ronald Reuel");
  });
});

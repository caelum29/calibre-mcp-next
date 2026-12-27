// The Old server's title cross-check (#198), ported as characterization (ADR-0017, #461).
import { describe, expect, it } from "vitest";
import { titlesAgree } from "../../../src/domain/curation/title-agreement.js";

describe("titlesAgree (#198)", () => {
  it("agrees when the provider title is a shorter form of the book's title", () => {
    expect(titlesAgree("Clean Code: A Handbook of Agile Software Craftsmanship", "Clean Code")).toBe(true);
  });

  it("disagrees when only one word of several is shared", () => {
    expect(titlesAgree("Python Testing with pytest", "Python Crash Course")).toBe(false);
  });

  it("does not count articles as shared words", () => {
    expect(titlesAgree("The Hobbit", "The Lord of the Rings")).toBe(false);
  });

  it("ignores accents", () => {
    expect(titlesAgree("Café", "Cafe")).toBe(true);
  });

  it("does not call a title without comparable words a mismatch", () => {
    expect(titlesAgree("Python Testing with pytest", "…")).toBe(true);
  });
});

// Artem's review: titles agree on a significant-word subset (subtitles, edition suffixes);
// EN/RU stop-words don't count.
describe("titlesAgree — relaxed rules (#198)", () => {
  it("agrees when the provider adds a subtitle", () => {
    expect(titlesAgree("Refactoring", "Refactoring: Improving the Design of Existing Code")).toBe(true);
  });

  it("agrees when the provider adds an edition suffix", () => {
    expect(titlesAgree("Effective Java", "Effective Java, Third Edition")).toBe(true);
  });

  it("agrees on a RU title plus subtitle", () => {
    expect(titlesAgree("Совершенный код", "Совершенный код. Мастер-класс")).toBe(true);
  });

  it("disagrees on unrelated RU titles", () => {
    expect(titlesAgree("Война и мир", "Анна Каренина")).toBe(false);
  });

  it("never reports a mismatch for a stop-word-only title", () => {
    expect(titlesAgree("Of and For", "Anything Else Entirely")).toBe(true);
  });

  it("never reports a mismatch for a RU stop-word-only title", () => {
    expect(titlesAgree("И в на", "Совершенный код")).toBe(true);
  });
});

// Artem's second review: one shared generic word ("python") is not agreement. Titles agree on a
// significant-word subset OR at least 2 shared significant words; the ratio is gone.
describe("titlesAgree — subset or 2 shared significant words (#198)", () => {
  it("disagrees when the only shared word is a generic one", () => {
    expect(titlesAgree("Python Testing with pytest", "Python Crash Course")).toBe(false);
  });

  it("agrees on 2+ shared words without either title being a subset", () => {
    expect(titlesAgree("Designing Data-Intensive Applications", "Data-Intensive Applications in Practice")).toBe(true);
  });

  it("agrees when a 1-word title is a subset of the other", () => {
    expect(titlesAgree("Refactoring", "Refactoring Databases")).toBe(true);
  });

  it("does not count shared EN stop-words toward the 2 words", () => {
    expect(titlesAgree("Python for the Web", "Python for the Data Scientist")).toBe(false);
  });

  it("does not count shared RU stop-words toward the 2 words", () => {
    expect(titlesAgree("Python в науке", "Python в бизнесе")).toBe(false);
  });
});

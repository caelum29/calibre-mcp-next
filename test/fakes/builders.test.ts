import { describe, expect, it } from "vitest";
import { aBook, aLibrary } from "./builders.js";

describe("entity builders", () => {
  it("make a valid Book with a fresh id each time, so parallel and shuffled tests cannot clash", () => {
    const first = aBook();
    const second = aBook();
    expect(first.id).not.toBe(second.id);
    expect(first.title).not.toBe(second.title);
  });

  it("override any field and keep the rest", () => {
    const book = aBook({ title: "Pride and Prejudice", formats: ["EPUB", "PDF"] });
    expect(book).toMatchObject({ title: "Pride and Prejudice", formats: ["EPUB", "PDF"], customFields: [] });
  });

  it("never share arrays or objects between Books", () => {
    const first = aBook();
    first.tags.push("mutated");
    first.identifiers["isbn"] = "x";
    expect(aBook().tags).toEqual([]);
    expect(aBook().identifiers).toEqual({});
  });

  it("number Libraries so two in one test have different Library IDs", () => {
    expect(aLibrary().id).not.toBe(aLibrary().id);
    expect(aLibrary({ id: "Comics", name: "Comics" })).toEqual({ id: "Comics", name: "Comics" });
  });
});

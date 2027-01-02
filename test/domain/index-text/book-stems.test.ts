// The stems the Index stores of a Book, all in the Book's own language.
import { describe, expect, it } from "vitest";
import { bookStems } from "../../../src/domain/index-text/book-stems.js";
import { createFakeStemmer } from "../../fakes/fake-stemmer.js";

describe("bookStems", () => {
  it("stems title and authors together, the metadata text, and each Chunk", () => {
    const book = {
      title: "Running",
      authors: ["Ann Runs", "Bo Ray"],
      metadataText: "Threads",
      chunks: ["runs", "a b"],
    };
    expect(bookStems(book, createFakeStemmer())).toEqual({
      name: "run ann run bo ray",
      metadata: "thread",
      chunks: ["run", "a b"],
    });
  });

  it("stems a word in the language of the Book", () => {
    const book = { title: "Програмування", authors: [], metadataText: "", chunks: ["програмування"] };
    const name = (language?: "ru" | "uk") => bookStems({ ...book, language }, createFakeStemmer()).name;
    expect([name("uk"), name("ru"), name()]).toEqual(["програм", "програмуван", "програмуван"]);
  });
});

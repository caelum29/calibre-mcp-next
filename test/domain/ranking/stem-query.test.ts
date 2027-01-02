// A query stemmed for the keyword half: one stem per language the Books may be stemmed in, and its identifiers.
import { describe, expect, it } from "vitest";
import { stemQuery } from "../../../src/domain/ranking/stem-query.js";
import { createFakeStemmer } from "../../fakes/fake-stemmer.js";

const stemmer = createFakeStemmer();

describe("stemQuery", () => {
  it("gives each word its place and its stem", () => {
    expect(stemQuery("Running threads", stemmer)).toEqual({
      text: "Running threads",
      words: [
        { index: 0, length: 7, stems: ["run"] },
        { index: 8, length: 7, stems: ["thread"] },
      ],
      identifiers: [],
    });
  });

  it("stems a word of more than one language of the Library in each", () => {
    const { words } = stemQuery("програмування", stemmer, new Set(["ru", "uk"]));
    expect(words.map(({ stems }) => stems)).toEqual([["програмуван", "програм"]]);
  });

  it("names the identifiers beside the words they are cut into", () => {
    const { words, identifiers } = stemQuery("threads-runs in C++.", stemmer);
    expect(words.map(({ stems }) => stems)).toEqual([["thread"], ["run"], ["in"], ["c"]]);
    expect(identifiers).toEqual([
      { raw: "threads-runs", stems: ["thread", "run"] },
      { raw: "c++", stems: ["c"] },
    ]);
  });
});

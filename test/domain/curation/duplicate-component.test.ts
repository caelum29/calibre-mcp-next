// The Books linked to a selected one by searches (#492): a candidate read for one Book still counts for
// the next, and a hit whose Book is gone by the read is left out.
import { describe, expect, it } from "vitest";
import { duplicateComponents } from "../../../src/domain/curation/duplicate-component.js";
import { duplicateSearches } from "../../../src/domain/curation/duplicate-searches.js";
import { ok } from "../../../src/domain/kernel/result.js";
import { aBook } from "../../fakes/builders.js";

describe("duplicateComponents", () => {
  it("links a Book through a copy, though an earlier search had read it already", async () => {
    // 1 and 3 name other authors, so only 2, without authors, links them.
    const books = [
      aBook({ id: 1, title: "Dune", authors: ["X"] }),
      aBook({ id: 2, title: "Dune", authors: [] }),
      aBook({ id: 3, title: "Dune", authors: ["Y"] }),
    ];
    const linked = await duplicateComponents(books.slice(0, 1), {
      hitsOf: () => Promise.resolve(ok({ total: 4, bookIds: [1, 2, 3, 99] })),
      summariesOf: (ids) => Promise.resolve(ok(books.filter((book) => ids.includes(book.id)))),
    });
    expect(linked.ok && linked.value.map((book) => book.id)).toEqual([1, 2, 3]);
  });
});

describe("duplicateSearches", () => {
  it("sends no search for a Book whose title has no words and that has no ISBN", () => {
    expect(duplicateSearches({ id: 1, title: "", authors: [], identifiers: {} })).toEqual([]);
  });
});

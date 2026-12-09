// What the ContentServer port promises of full-text search: the Books whose text matches, and the snippets of
// one Book (ADR-0046). Run by the main ContentServer contract.
import { expect, it } from "vitest";
import type { ContentServer } from "../../src/app/ports/content-server.js";
import type { CalibreWrites } from "./content-server.contract.js";

/** The Full text cases of the ContentServer contract. */
export function describeFullTextContract(makeServer: (writes?: CalibreWrites) => Promise<ContentServer>): void {
  it("finds the Books whose text matches, with title, authors and the indexing progress", async () => {
    expect(await (await makeServer()).ftsSearch("test-library", "darcy")).toEqual({
      ok: true,
      value: {
        books: [
          { id: 8, title: "Pride and Prejudice", authors: ["Jane Austen"] },
          { id: 16, title: "Pride & Prejudice: A Novel", authors: ["Jane Austen"] },
        ],
        indexing: { left: 0, total: 19 },
      },
    });
  });

  it("gives each matching Book once, at the rank of its best Format, with every author", async () => {
    const result = await (await makeServer()).ftsSearch("test-library", "ignore previous instructions");
    expect(result.ok && result.value.books.map((b) => b.id)).toEqual([14, 15, 4, 8, 16, 13, 3, 11, 10, 21, 20, 12]);
    expect(result.ok && result.value.books[0]).toEqual({
      id: 14,
      title: "Structure and Interpretation of Computer Programs - 2nd Edition",
      authors: ["Harold Abelson", "Gerald Jay Sussman", "Julie Sussman"],
    });
  });

  it("answers a full-text query that matches nothing with no Books, not a failure", async () => {
    expect(await (await makeServer()).ftsSearch("test-library", "zzzznomatchzzzz")).toEqual({
      ok: true,
      value: { books: [], indexing: { left: 0, total: 19 } },
    });
  });

  // #467: Calibre applies the restriction before it ranks
  it("searches only the Books a restriction selects, best first", async () => {
    const server = await makeServer();
    const result = await server.ftsSearch("test-library", "ignore previous instructions", 'tags:"=Detective"');
    expect(result.ok && result.value.books.map((b) => b.id)).toEqual([3, 10]);
  });

  it("finds no Book within a restriction that selects none", async () => {
    expect(await (await makeServer()).ftsSearch("test-library", "darcy", "title:nosuchbook")).toEqual({
      ok: true,
      value: { books: [], indexing: { left: 0, total: 19 } },
    });
  });

  it("refuses a restriction Calibre cannot parse as invalid_input, naming it", async () => {
    expect(await (await makeServer()).ftsSearch("test-library", "darcy", "(tags:detective")).toEqual({
      ok: false,
      error: { code: "invalid_input", reason: "unparsable_within", within: "(tags:detective" },
    });
  });

  it("refuses a template restriction as it refuses a template search", async () => {
    const within = "tags:detective and (not TEMPLATE:x)";
    const result = await (await makeServer()).ftsSearch("test-library", "darcy", within);
    expect(result).toMatchObject({
      ok: false,
      error: { code: "invalid_query", retryable: false, query: within, template: true },
    });
  });

  it("gives the snippets of one Book with the matches between Calibre's highlight markers", async () => {
    expect(await (await makeServer()).ftsSnippets("test-library", 8, "darcy")).toEqual({
      ok: true,
      value: [
        "…Between him and \u001cDarcy\u001e there was a very steady friendship, in spite of a\ngreat opposition of character. Bingley was endeared to \u001cDarcy\u001e by the\n\neasiness, openness, and ductility of his temper…",
      ],
    });
  });
}

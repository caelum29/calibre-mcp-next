// Tool seam (#276): calibre_rename_category_item with field authors, through the in-memory MCP client over
// a FakeContentServer that holds the Test library's authors and renames them as the #360 recordings do.
// The Preview says what an author rename does beyond a tag rename: Book folders move, author_sort is
// computed again, the author's own sort is reset or kept, a merge reorders a Book's authors, and a
// query that finds only some Books splits the author. Every fact is in the text too (ADR-0010).
import type { ElicitResult } from "@modelcontextprotocol/client";
import { afterEach, describe, expect, it } from "vitest";
import { z } from "zod";
import type { JsonObject } from "../../src/domain/kernel/json.js";
import { parityGaps } from "../catalog/channel-parity.js";
import { aBook, aLibrary } from "../fakes/builders.js";
import { FakeContentServer } from "../fakes/fake-content-server.js";
import { connectStdio, fakeSettings, type Connected } from "../helpers.js";

const open: Connected[] = [];
afterEach(async () => {
  await Promise.all(open.splice(0).map((c) => c.close()));
});

const RENAME = "calibre_rename_category_item";
const REMOVE = "calibre_remove_category_item";
const url = fakeSettings.serverUrl;
const testLibrary = aLibrary({ id: "test-library", name: "test-library" });
const link = (id: number) => `${url}/#book_id=${id}&library_id=test-library&panel=book_details`;

/** The Books of the Test library the #360 recordings renamed authors on, with their authors in order. */
function authorsLibrary(): FakeContentServer {
  return new FakeContentServer({
    url,
    info: { libraries: [testLibrary], defaultLibraryId: testLibrary.id },
    books: {
      [testLibrary.id]: [
        aBook({ id: 3, title: "The Adventures of Sherlock Holmes", authors: ["Arthur Conan Doyle"] }),
        aBook({ id: 4, title: "The Federalist Papers", authors: ["Alexander Hamilton", "John Jay", "James Madison"] }),
        aBook({ id: 5, title: "Красавице, которая нюхала табак", authors: ["Александр Пушкин"] }),
        aBook({ id: 10, title: "The Memoirs of Sherlock Holmes", authors: ["Arthur Conan Doyle"] }),
        aBook({ id: 13, title: "Introduction to Modern Statistics", authors: ["Mine Çetinkaya-Rundel"] }),
        aBook({
          id: 14,
          title: "Structure and Interpretation of Computer Programs",
          authors: ["Harold Abelson", "Gerald Jay Sussman", "Julie Sussman"],
        }),
      ],
    },
    matches: { [testLibrary.id]: { "id:3": [3], "id:10": [10] } },
  });
}

async function connect(server: FakeContentServer, answer?: () => ElicitResult) {
  const connected = await connectStdio({ pin: "2026-07-28" }, [], {
    server,
    settings: { ...fakeSettings, writeEnabled: true },
    ...(answer && { clientCapabilities: { elicitation: { form: {} } } }),
  });
  open.push(connected);
  const asked: string[] = [];
  if (answer) {
    connected.client.setRequestHandler("elicitation/create", (request) => {
      asked.push(request.params.message);
      return answer();
    });
  }
  const call = async (args: JsonObject, name = RENAME) => {
    const result = await connected.client.callTool({ name, arguments: args });
    const text = result.content.map((c) => (c.type === "text" ? c.text : "")).join("\n");
    return { isError: result.isError === true, text, data: result.structuredContent ?? {} };
  };
  return { call, asked };
}

type Call = Awaited<ReturnType<typeof connect>>["call"];

const confirmationOf = (data: unknown): string => z.object({ confirmation: z.string() }).parse(data).confirmation;

/** The in-band Preview of a rename, then the call that passes its confirmation. */
async function confirmed(call: Call, args: JsonObject) {
  const preview = await call(args);
  return { preview, applied: await call({ ...args, confirmation: confirmationOf(preview.data) }) };
}

/** Each Book's authors, by id. */
async function authorsOf(server: FakeContentServer) {
  const found = await server.bookSummaries(testLibrary.id, [3, 4, 5, 10, 13, 14]);
  return found.ok ? Object.fromEntries(found.value.map(({ id, authors }) => [id, authors])) : found;
}

const authors = (item: string, newName: string, query?: string): JsonObject => ({
  field: "authors",
  item,
  new_name: newName,
  ...(query !== undefined && { query }),
});

describe("calibre_rename_category_item with field authors", () => {
  it("renames the first author of a Book, saying its folder moves, author_sort is computed again and the own sort is reset", async () => {
    const server = authorsLibrary();
    const { call } = await connect(server);
    const { preview, applied } = await confirmed(call, authors("александр пушкин", "Alexander Pushkin"));
    expect(preview.data).toMatchObject({
      outcome: "preview",
      field: "authors",
      item: "Александр Пушкин",
      new_name: "Alexander Pushkin",
      book_count: 1,
      merges_into_book_count: null,
      author_rename: {
        moved_book_count: 1,
        first_moved_book_id: 5,
        own_sort: "computed",
        reordered_books: [],
        reordered_book_count: 0,
      },
    });
    expect(preview.text).toContain(
      `Calibre moves the folder and renames the Format files of 1 Book, whose first author changes; the first is Book 5 (${link(5)}).`,
    );
    expect(preview.text).toContain(
      "Calibre computes author_sort again for each Book it changes, so a hand-set author_sort is lost.",
    );
    expect(preview.text).toContain(
      'Calibre resets the author\'s own sort (Manage authors) to the one computed for "Alexander Pushkin"; its link stays.',
    );
    expect(parityGaps(preview.data, preview.text)).toEqual([]);
    expect(applied.data).toMatchObject({ outcome: "renamed", book_count: 1, author_rename: null });
    expect(await authorsOf(server)).toMatchObject({ 5: ["Alexander Pushkin"] });
  });

  it("says no folder moves when the renamed author is not the first of any Book", async () => {
    const { call } = await connect(authorsLibrary());
    const { data, text } = await call(authors("James Madison", "J. Madison"));
    expect(data).toMatchObject({ author_rename: { moved_book_count: 0, first_moved_book_id: null } });
    expect(text).toContain("No Book's folder or Format files move: no Book's first author changes.");
  });

  it("merges into an author a Book carries too, naming the Book's new author order and keeping the target's sort", async () => {
    const server = authorsLibrary();
    const { call } = await connect(server);
    const { preview, applied } = await confirmed(call, authors("Julie Sussman", "harold abelson"));
    expect(preview.data).toMatchObject({
      new_name: "Harold Abelson",
      merges_into_book_count: 1,
      author_rename: {
        moved_book_count: 1,
        first_moved_book_id: 14,
        own_sort: "kept",
        reordered_books: [{ book_id: 14, authors: expect.stringContaining("Gerald Jay Sussman, Harold Abelson") }],
        reordered_book_count: 1,
      },
    });
    expect(preview.text).toContain(
      '1 Book carries both names, so "Harold Abelson" takes the place of "Julie Sussman" and the authors become:',
    );
    expect(preview.text).toContain("Book 14: Gerald Jay Sussman, Harold Abelson");
    expect(preview.text).toContain('The own sort and link of "Harold Abelson" in Calibre (Manage authors) are kept.');
    expect(parityGaps(preview.data, preview.text)).toEqual([]);
    expect(applied.data).toMatchObject({ outcome: "renamed", new_name: "Harold Abelson" });
    expect(await authorsOf(server)).toMatchObject({ 14: ["Gerald Jay Sussman", "Harold Abelson"] });
  });

  it("splits the author when the query finds only some of its Books, and says so with both counts", async () => {
    const server = authorsLibrary();
    const { call } = await connect(server);
    const { preview, applied } = await confirmed(call, authors("Arthur Conan Doyle", "A. C. Doyle", "id:10"));
    expect(preview.data).toMatchObject({
      query: "id:10",
      book_count: 1,
      other_book_count: 1,
      author_rename: { own_sort: "computed" },
    });
    expect(preview.text).toContain(
      "The author is split: 1 found Book gets the new name, 1 other Book keeps the old one.",
    );
    expect(preview.text).toContain(
      '"A. C. Doyle" is a new author with a computed sort; "Arthur Conan Doyle" keeps its own sort and link.',
    );
    expect(parityGaps(preview.data, preview.text)).toEqual([]);
    expect(applied.data).toMatchObject({ outcome: "renamed", book_count: 1 });
    expect(await authorsOf(server)).toMatchObject({ 3: ["Arthur Conan Doyle"], 10: ["A. C. Doyle"] });
  });

  it("changes the case of an author on every Book, sending no query, and moves each Book it is first on", async () => {
    const server = authorsLibrary();
    const { call } = await connect(server);
    const { preview } = await confirmed(call, authors("Arthur Conan Doyle", "arthur conan doyle", "id:3"));
    expect(preview.data).toMatchObject({ query: null, book_count: 2, author_rename: { moved_book_count: 2 } });
    expect(server.itemChanges).toEqual([
      {
        libraryId: "test-library",
        action: "rename",
        field: "authors",
        item: "Arthur Conan Doyle",
        newName: "arthur conan doyle",
      },
    ]);
    expect(await authorsOf(server)).toMatchObject({ 3: ["arthur conan doyle"], 10: ["arthur conan doyle"] });
  });

  it("asks the human with a form that says what an author rename does", async () => {
    const { call, asked } = await connect(authorsLibrary(), () => ({ action: "accept", content: { confirm: true } }));
    const result = await call(authors("Julie Sussman", "Harold Abelson"));
    expect(asked[0]).toContain('Rename the authors item "Julie Sussman" to "Harold Abelson" on 1 Book');
    expect(asked[0]).toContain("Calibre moves the folder and renames the Format files of 1 Book");
    expect(asked[0]).toContain("Book 14: Gerald Jay Sussman, Harold Abelson");
    expect(result.data).toMatchObject({ outcome: "renamed" });
  });

  it("is invalid_input for a new_name that holds &, which Calibre would split into two authors, before any search", async () => {
    const server = authorsLibrary();
    const { call } = await connect(server);
    const result = await call(authors("John Jay", "John Jay & Someone"));
    expect(result.text).toMatch(/^\[invalid_input\] .*"&"/);
    expect(server.searches).toEqual([]);
  });
});

describe("calibre_rename_category_item merging an author with a query that leaves other Books", () => {
  // #370 recordings: Calibre writes the found Books through set_field, which keeps the first of two equal names
  it("names the new author order of the Books that carry both names, and counts the ones that move", async () => {
    const server = authorsLibrary();
    await server.setFields({ libraryId: testLibrary.id, bookId: 13, changes: { authors: ["Julie Sussman"] } });
    await server.setFields({
      libraryId: testLibrary.id,
      bookId: 14,
      changes: { authors: ["Julie Sussman", "Gerald Jay Sussman", "Harold Abelson"] },
    });
    const { call } = await connect(server);
    const query = 'authors:"=Gerald Jay Sussman"';
    const { preview, applied } = await confirmed(call, authors("Julie Sussman", "Harold Abelson", query));
    expect(preview.data).toMatchObject({
      book_count: 1,
      other_book_count: 1,
      merges_into_book_count: 1,
      author_rename: {
        moved_book_count: 1,
        first_moved_book_id: 14,
        own_sort: "kept",
        reordered_books: [{ book_id: 14, authors: expect.stringContaining("Harold Abelson, Gerald Jay Sussman") }],
        reordered_book_count: 1,
      },
    });
    expect(preview.text).toContain("Book 14: Harold Abelson, Gerald Jay Sussman");
    expect(preview.text).not.toContain("may change");
    expect(parityGaps(preview.data, preview.text)).toEqual([]);
    expect(applied.data).toMatchObject({ outcome: "renamed" });
    expect(await authorsOf(server)).toMatchObject({
      13: ["Julie Sussman"],
      14: ["Harold Abelson", "Gerald Jay Sussman"],
    });
  });
});

describe("calibre_remove_category_item with field authors", () => {
  it("is invalid_input steering to the rename tool, before any search", async () => {
    const server = authorsLibrary();
    const { call } = await connect(server);
    const result = await call({ field: "authors", item: "John Jay" }, REMOVE);
    expect(result.text).toMatch(/^\[invalid_input\] Calibre cannot remove an author.*calibre_rename_category_item/);
    expect(server.searches).toEqual([]);
  });
});

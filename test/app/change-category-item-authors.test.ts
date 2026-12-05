// Use-case seam (#276): changeCategoryItem renaming an author over FakeContentServer, for what the tool
// tests cannot set up: more carriers than one Book summaries batch, a first moved Book past the listed
// ones, a failed read of the carriers, and a Book gone between the search and the read.
import { describe, expect, it } from "vitest";
import { createCategoryItems } from "../../src/app/category-items.js";
import { changeCategoryItem, type ChangeCategoryItemRequest } from "../../src/app/change-category-item.js";
import { createLibraryResolver } from "../../src/app/library-resolver.js";
import type { ContentServer } from "../../src/app/ports/content-server.js";
import type { Book } from "../../src/domain/book/book.js";
import { aBook, aLibrary } from "../fakes/builders.js";
import { FakeContentServer } from "../fakes/fake-content-server.js";
import { FakeSigner } from "../fakes/fake-signer.js";

const url = "http://localhost:8080";
const LIB = "test-library";
const rename = { action: "rename", field: "authors", item: "Julie Sussman", newName: "J. Sussman" } as const;

function shelf(books: Book[]): FakeContentServer {
  return new FakeContentServer({
    url,
    info: { libraries: [aLibrary({ id: LIB, name: LIB })], defaultLibraryId: LIB },
    books: { [LIB]: books },
  });
}

/** Books 1 to n, each with Julie Sussman as the second author, except the ones in `first`. */
const sussman = (n: number, first: readonly number[] = []): Book[] =>
  Array.from({ length: n }, (_, at) => {
    const id = at + 1;
    const authors = first.includes(id) ? ["Julie Sussman"] : ["Harold Abelson", "Julie Sussman"];
    return aBook({ id, title: `Title ${id}`, authors });
  });

const run = (server: FakeContentServer, request: ChangeCategoryItemRequest, read: ContentServer = server) =>
  changeCategoryItem(
    {
      server: read,
      writes: server,
      libraries: createLibraryResolver({ server }),
      items: createCategoryItems({ server: read }),
      signer: new FakeSigner(),
      clock: { now: () => Date.parse("2026-12-03T12:00:00Z") },
      settings: { serverUrl: url },
    },
    request,
  );

async function previewOf(server: FakeContentServer, read: ContentServer = server) {
  const report = await run(server, rename, read);
  if (!report.ok || report.value.outcome !== "preview") throw new Error(`no Preview: ${JSON.stringify(report)}`);
  return report.value;
}

/** `server` with every bookSummaries call's ids recorded. */
function recordingSummaries(server: FakeContentServer) {
  const reads: number[][] = [];
  const read = new Proxy<ContentServer>(server, {
    get: (_target, name) =>
      name === "bookSummaries"
        ? (libraryId: string, ids: readonly number[]) => {
            reads.push([...ids]);
            return server.bookSummaries(libraryId, ids);
          }
        : server.search.bind(server),
  });
  return { read, reads };
}

describe("changeCategoryItem renaming an author", () => {
  it("reads every carrier's authors in batches of 100, and lists the first 20 of them", async () => {
    const server = shelf(sussman(250, [230]));
    const { read, reads } = recordingSummaries(server);

    const preview = await previewOf(server, read);

    expect(reads.filter((ids) => ids.length > 1).map((ids) => [ids[0], ids.length])).toEqual([
      [1, 100],
      [101, 100],
      [201, 50],
    ]);
    expect(preview.books.map(({ id }) => id)).toEqual(Array.from({ length: 20 }, (_, at) => at + 1));
    expect(preview.authorRename).toEqual({
      movedBookCount: 1,
      firstMovedId: 230,
      firstMovedLink: `${url}/#book_id=230&library_id=${LIB}&panel=book_details`,
      ownSort: "computed",
      reordered: [],
      reorderedCount: 0,
    });
  });

  it("sends no empty read when the carriers fill the last batch", async () => {
    const server = shelf(sussman(200));
    const { read, reads } = recordingSummaries(server);

    await previewOf(server, read);

    expect(reads.filter((ids) => ids.length !== 1).map((ids) => ids.length)).toEqual([100, 100]);
  });

  it("gives no link and moves no Book when the author is first on none", async () => {
    expect((await previewOf(shelf(sussman(2)))).authorRename).toEqual({
      movedBookCount: 0,
      ownSort: "computed",
      reordered: [],
      reorderedCount: 0,
    });
  });

  it.each([
    ["without a query", undefined, [{ id: 1, authors: ["Gerald Jay Sussman", "Harold Abelson"] }]],
    [
      "with a query that finds every Book of the author",
      'authors:"=Gerald Jay Sussman"',
      [{ id: 1, authors: ["Gerald Jay Sussman", "Harold Abelson"] }],
    ],
    // #370 recordings: Calibre writes the found Books through set_field, which keeps the target first here
    ["with a query that leaves other Books", "id:1", [{ id: 1, authors: ["Harold Abelson", "Gerald Jay Sussman"] }]],
  ])("names the author order of a merge %s as Calibre writes it", async (_, query, reordered) => {
    const sicp = aBook({ id: 1, authors: ["Harold Abelson", "Gerald Jay Sussman", "Julie Sussman"] });
    const other = aBook({ id: 2, authors: query === "id:1" ? ["Julie Sussman"] : ["Jane Austen"] });
    const server = new FakeContentServer({
      url,
      info: { libraries: [aLibrary({ id: LIB, name: LIB })], defaultLibraryId: LIB },
      books: { [LIB]: [sicp, other] },
      matches: { [LIB]: { "id:1": [1] } },
    });
    const merge = { ...rename, newName: "Harold Abelson", ...(query !== undefined && { query }) };

    const report = await run(server, merge);

    expect(report).toMatchObject({ ok: true, value: { authorRename: { reordered, reorderedCount: 1 } } });
  });

  it("fails with the read of the carriers that failed, and writes nothing", async () => {
    const server = shelf(sussman(3));
    const down = { code: "unreachable", retryable: true, url } as const;
    const failing = new Proxy<ContentServer>(server, {
      get: (_target, name) =>
        name === "bookSummaries"
          ? (libraryId: string, ids: readonly number[]) =>
              ids.length > 1 ? Promise.resolve({ ok: false, error: down }) : server.bookSummaries(libraryId, ids)
          : server.search.bind(server),
    });

    expect(await run(server, rename, failing)).toEqual({ ok: false, error: { ...down, libraryId: LIB } });
    expect(server.itemChanges).toEqual([]);
  });

  it("leaves out a Book gone between the search and the read", async () => {
    const server = shelf(sussman(3));
    const vanishing = new Proxy<ContentServer>(server, {
      get: (_target, name) =>
        name === "bookSummaries"
          ? (libraryId: string, ids: readonly number[]) =>
              server.bookSummaries(
                libraryId,
                ids.filter((id) => id !== 2),
              )
          : server.search.bind(server),
    });

    const preview = await previewOf(server, vanishing);

    expect([preview.bookCount, preview.books.map(({ id }) => id)]).toEqual([3, [1, 3]]);
  });

  it("reads only the listed Books of a tag rename, and says nothing of authors", async () => {
    const server = new FakeContentServer({
      url,
      info: { libraries: [aLibrary({ id: LIB, name: LIB })], defaultLibraryId: LIB },
      books: { [LIB]: Array.from({ length: 30 }, (_, at) => aBook({ id: at + 1, tags: ["Fiction"] })) },
    });
    const { read, reads } = recordingSummaries(server);

    const report = await run(server, { action: "rename", field: "tags", item: "Fiction", newName: "Novel" }, read);

    expect(reads.filter((ids) => ids.length > 1).map((ids) => ids.length)).toEqual([20]);
    expect(report).toMatchObject({ ok: true, value: { outcome: "preview" } });
    expect(report.ok && report.value.outcome === "preview" && "authorRename" in report.value).toBe(false);
  });
});

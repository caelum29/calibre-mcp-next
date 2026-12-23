// Use-case seam: calibre_find_duplicates over FakeContentServer (#491, Spec #483 Q5): the file sizes of a
// shared Format, each Book's Annotation count, the Annotations read for the page's Books only, and the
// Target Book decided by Annotations.
import { describe, expect, it } from "vitest";
import { findDuplicates, type FindDuplicatesRequest } from "../../src/app/find-duplicates.js";
import { createLibraryResolver } from "../../src/app/library-resolver.js";
import type { Book } from "../../src/domain/book/book.js";
import type { DuplicateRun } from "../../src/domain/curation/duplicate-run.js";
import { aBook, aLibrary, anAnnotation } from "../fakes/builders.js";
import { FakeContentServer, formatFileKey } from "../fakes/fake-content-server.js";

const library = aLibrary({ id: "My_Books", name: "My Books" });

const twins = (ids: [number, number], title: string, over: Partial<Book> = {}): Book[] =>
  ids.map((id) => aBook({ id, title, authors: ["Jane Austen"], ...over }));

function serving(books: Book[], options: ConstructorParameters<typeof FakeContentServer>[0] = {}): FakeContentServer {
  return new FakeContentServer({
    info: { libraries: [library], defaultLibraryId: library.id },
    books: { [library.id]: books },
    ...options,
  });
}

async function run(server: FakeContentServer, request: Partial<FindDuplicatesRequest> = {}): Promise<DuplicateRun> {
  const ports = { server, libraries: createLibraryResolver({ server }), settings: { writeEnabled: true } };
  const result = await findDuplicates(ports, { limit: 20, ...request });
  if (!result.ok) throw new Error(JSON.stringify(result.error));
  return result.value;
}

const countsOf = (result: DuplicateRun) =>
  result.groups.flatMap((group) => group.books.map((book) => [book.id, book.annotationCount]));

describe("findDuplicates: Format sizes", () => {
  it("gives each Book's file size for a Format two Books both have, and none for a Format of one", async () => {
    const books = [
      aBook({ id: 12, title: "Emma", authors: ["Jane Austen"], formats: ["PDF"] }),
      aBook({ id: 21, title: "Emma", authors: ["Jane Austen"], formats: ["EPUB", "PDF"] }),
    ];
    const files = {
      [formatFileKey(library.id, 12, "PDF")]: new Uint8Array(3000),
      [formatFileKey(library.id, 21, "PDF")]: new Uint8Array(2000),
    };
    const [group] = (await run(serving(books, { files }))).groups;
    expect(group?.differ).toContainEqual({
      fact: "both_have_format",
      bookIds: [12, 21],
      value: "PDF",
      sizes: [3000, 2000],
    });
    expect(group?.differ.filter((fact) => fact.fact === "both_have_format")).toHaveLength(1);
  });
});

describe("findDuplicates: Annotations", () => {
  const annotations = {
    [library.id]: [
      anAnnotation({ bookId: 2 }),
      anAnnotation({ bookId: 2, type: "bookmark" }),
      { id: 900, bookId: 2, removed: true as const },
      anAnnotation({ bookId: 3 }),
    ],
  };

  it("counts each Book's highlights and bookmarks, not the removed ones", async () => {
    const server = serving(twins([1, 2], "Emma"), { annotations });
    expect(countsOf(await run(server))).toEqual([
      [1, 0],
      [2, 2],
    ]);
  });

  it("reads Annotations for the Books of the page's groups only", async () => {
    const server = serving([...twins([1, 2], "Emma"), ...twins([3, 4], "Persuasion")], { annotations });
    const first = await run(server, { limit: 1 });
    expect(server.annotationCalls.map((call) => call.bookId)).toEqual([1, 2]);
    await run(server, { limit: 1, cursor: first.nextCursor ?? "" });
    expect(server.annotationCalls.map((call) => call.bookId)).toEqual([1, 2, 3, 4]);
  });

  it("recommends the Book with Annotations over the lower id", async () => {
    const server = serving(twins([1, 2], "Emma"), { annotations });
    const [group] = (await run(server)).groups;
    expect(group).toMatchObject({ targetId: 2, targetRule: "annotations", sourceIds: [1] });
  });

  it("ranks more filled Fields before Annotations", async () => {
    const books = [
      ...twins([1, 2], "Emma").slice(1),
      aBook({ id: 1, title: "Emma", authors: ["Jane Austen"], publisher: "Penguin" }),
    ];
    const [group] = (await run(serving(books, { annotations }))).groups;
    expect(group).toMatchObject({ targetId: 1, targetRule: "fields" });
  });

  it("gives the groups without counts when the login may not read Annotations", async () => {
    const server = serving(twins([1, 2], "Emma"), { annotations });
    const url = "http://localhost:8080";
    server.failAnnotationsWith({ code: "write_access_denied", retryable: false, url, reason: "read-only" });
    const result = await run(server);
    expect(countsOf(result)).toEqual([
      [1, null],
      [2, null],
    ]);
    expect(result).toMatchObject({ annotationsUnavailable: "write_access_denied" });
    expect(result.groups[0]).toMatchObject({ targetId: 1, targetRule: "lowest_id" });
  });

  it("says a Calibre too old for Annotations gives no counts", async () => {
    const server = serving(twins([1, 2], "Emma"), { annotations });
    server.failAnnotationsWith({ code: "calibre_too_old", retryable: false, url: "http://x", needed: "9.18" });
    expect(await run(server)).toMatchObject({ annotationsUnavailable: "calibre_too_old" });
  });

  it("fails the call when reading Annotations fails another way", async () => {
    const server = serving(twins([1, 2], "Emma"), { annotations });
    server.failAnnotationsWith({ code: "timeout", retryable: true, url: "http://x", attempts: 3 });
    const ports = { server, libraries: createLibraryResolver({ server }), settings: { writeEnabled: true } };
    expect(await findDuplicates(ports, { limit: 20 })).toMatchObject({
      ok: false,
      error: { code: "timeout", libraryId: library.id },
    });
  });
});

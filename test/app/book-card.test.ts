// Use-case seam (#24, ADR-0012): the Book card resolves the Widget handle calibre_get_book issued
// for one Book: its details, a download link per Format that never carries the login, and its cover.
import { describe, expect, it } from "vitest";
import { createBookCard } from "../../src/app/book-card.js";
import { createLibraryResolver } from "../../src/app/library-resolver.js";
import { createIssueWidgetHandle } from "../../src/app/widget-handles.js";
import { aBook, aLibrary } from "../fakes/builders.js";
import { coverKey, FakeContentServer } from "../fakes/fake-content-server.js";
import { FakeSigner } from "../fakes/fake-signer.js";

const myBooks = aLibrary({ id: "My Books", name: "My Books" });
const JPEG = { mimeType: "image/jpeg", bytes: new Uint8Array([0xff, 0xd8, 0xff, 0xe0]) };
const fluent = aBook({ id: 42, title: "Fluent Python", authors: ["Luciano Ramalho"], formats: ["EPUB", "PDF"] });

function shelf(): FakeContentServer {
  return new FakeContentServer({
    info: { libraries: [myBooks], defaultLibraryId: myBooks.id },
    books: { [myBooks.id]: [fluent, aBook({ id: 7 })] },
    covers: { [coverKey(myBooks.id, 42)]: JPEG },
  });
}

const cardOf = (server: FakeContentServer) =>
  createBookCard({
    server,
    libraries: createLibraryResolver({ server }),
    signer: new FakeSigner(),
    settings: { serverUrl: "https://books.example.org/" },
  });

const issued = (libraryId: string, bookIds: number[]) =>
  createIssueWidgetHandle({ signer: new FakeSigner() })({ libraryId, bookIds });

describe("bookCard", () => {
  it("gives the Book's details, a download link per Format, and its cover", async () => {
    const result = await cardOf(shelf())({ handle: issued("My Books", [42]) });
    expect(result).toMatchObject({
      ok: true,
      value: {
        details: { libraryId: "My Books", book: { id: 42, title: "Fluent Python", authors: ["Luciano Ramalho"] } },
        downloads: [
          { format: "EPUB", url: "https://books.example.org/get/EPUB/42/My%20Books" },
          { format: "PDF", url: "https://books.example.org/get/PDF/42/My%20Books" },
        ],
        cover: JPEG,
      },
    });
  });

  it("has no cover for a Book without one", async () => {
    const result = await cardOf(shelf())({ handle: issued("My Books", [7]) });
    expect(result.ok && result.value.cover).toBeNull();
  });

  it("refuses a handle that names more than one Book as invalid_handle", async () => {
    expect(await cardOf(shelf())({ handle: issued("My Books", [42, 7]) })).toEqual({
      ok: false,
      error: { code: "invalid_handle" },
    });
  });

  it("refuses a garbage handle as invalid_handle", async () => {
    expect(await cardOf(shelf())({ handle: "garbage" })).toEqual({ ok: false, error: { code: "invalid_handle" } });
  });

  it("answers a Book deleted since with book_not_found", async () => {
    const result = await cardOf(shelf())({ handle: issued("My Books", [404]) });
    expect(result).toMatchObject({ ok: false, error: { code: "book_not_found", libraryId: "My Books" } });
  });

  it("refuses a handle for a Library that no longer exists", async () => {
    const result = await cardOf(shelf())({ handle: issued("Old_Library", [42]) });
    expect(result).toMatchObject({ ok: false, error: { code: "library_not_found" } });
  });
});

describe("bookCard failures (#24 survivors)", () => {
  it("refuses a handle that names no Book", async () => {
    expect(await cardOf(shelf())({ handle: issued("My Books", []) })).toEqual({
      ok: false,
      error: { code: "invalid_handle" },
    });
  });

  it("fails with the Library named when the Content Server cannot give the Book", async () => {
    const server = shelf();
    server.failBookWith({ code: "timeout", retryable: true, url: "http://x", attempts: 1 });
    const result = await cardOf(server)({ handle: issued("My Books", [42]) });
    expect(result).toEqual({
      ok: false,
      error: { code: "timeout", retryable: true, url: "http://x", attempts: 1, libraryId: "My Books" },
    });
  });
});

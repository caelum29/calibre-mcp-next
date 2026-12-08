// Seam (#473): the one Book-ref resolver over FakeContentServer turns what a call names a Book by, a
// number or a uuid, into the Book's numeric id in a Library.
import { describe, expect, it } from "vitest";
import { createLibraryResolver } from "../../src/app/library-resolver.js";
import { aLibrary } from "../fakes/builders.js";
import { FakeContentServer } from "../fakes/fake-content-server.js";

const myBooks = aLibrary({ id: "My_Books", name: "My Books" });
const uuid = "0d6f0a3e-8a0e-4c1b-9a37-1f2e3d4c5b6a";

function resolver() {
  const server = new FakeContentServer({
    info: { libraries: [myBooks], defaultLibraryId: myBooks.id },
    matches: { [myBooks.id]: { [`uuid:"=${uuid}"`]: [42] } },
  });
  return { server, books: createLibraryResolver({ server }) };
}

describe("the Book-ref resolver", () => {
  it("takes a number or a numeric string as the Book id, with no request", async () => {
    const { server, books } = resolver();
    expect(await books.bookId(myBooks.id, 42)).toEqual({ ok: true, value: 42 });
    expect(await books.bookId(myBooks.id, " 42 ")).toEqual({ ok: true, value: 42 });
    expect(server.searches).toEqual([]);
  });

  it("finds a uuid, bare or as uuid:, in any case, with one search each", async () => {
    const { server, books } = resolver();
    for (const ref of [uuid, `uuid:${uuid}`, `UUID:${uuid.toUpperCase()}`]) {
      expect(await books.bookId(myBooks.id, ref)).toEqual({ ok: true, value: 42 });
    }
    expect(server.searches.map((s) => s.query)).toEqual([1, 2, 3].map(() => `uuid:"=${uuid}"`));
  });

  it("answers a uuid with no Book with book_not_found, naming it as sent", async () => {
    const unknown = "uuid:11111111-2222-4333-8444-555555555555";
    expect(await resolver().books.bookId(myBooks.id, unknown)).toEqual({
      ok: false,
      error: { code: "book_not_found", id: unknown, libraryId: "My_Books" },
    });
  });

  it("answers a string that is neither a number nor a uuid with book_not_found, with no request", async () => {
    const { server, books } = resolver();
    expect(await books.bookId(myBooks.id, "Fluent Python")).toMatchObject({
      ok: false,
      error: { code: "book_not_found", id: "Fluent Python" },
    });
    expect(server.searches).toEqual([]);
  });

  it("passes a Content Server failure of the uuid search through", async () => {
    const { server, books } = resolver();
    server.failSearchWith({ code: "timeout", retryable: true, url: "http://localhost:8080", attempts: 3 });
    expect(await books.bookId(myBooks.id, uuid)).toMatchObject({ ok: false, error: { code: "timeout" } });
  });
});

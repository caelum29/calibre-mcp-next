// Use-case seam of #474: getBook's opt-in cover image over FakeContentServer, in two sizes, with no
// cover request unless one is asked for.
import { describe, expect, it } from "vitest";
import { getBook } from "../../src/app/get-book.js";
import { createLibraryResolver } from "../../src/app/library-resolver.js";
import { withoutCoverQuery } from "../../src/domain/book/book-files.js";
import { aBook, aCalibreVersion, aLibrary } from "../fakes/builders.js";
import { coverKey, FakeContentServer } from "../fakes/fake-content-server.js";

const library = aLibrary({ id: "test-library", name: "test-library" });
const JPEG = { bytes: new Uint8Array([0xff, 0xd8, 0xff, 0xd9]), mimeType: "image/jpeg" };

/** Book 8 has a cover, Book 9 none. */
function testLibrary(): FakeContentServer {
  return new FakeContentServer({
    info: { libraries: [library], defaultLibraryId: library.id, calibreVersion: aCalibreVersion("9.20.0") },
    books: { [library.id]: [aBook({ id: 8 }), aBook({ id: 9 })] },
    matches: { [library.id]: { [withoutCoverQuery(9)]: [9] } },
    covers: { [coverKey(library.id, 8)]: JPEG },
  });
}

const over = (server: FakeContentServer) => ({
  server,
  libraries: createLibraryResolver({ server }),
  settings: { serverUrl: "http://localhost:8080" },
});

describe("getBook: cover image (#474)", () => {
  it.each(["thumbnail", "large"] as const)("gives Book 8's %s cover image", async (size) => {
    const server = testLibrary();
    const result = await getBook(over(server), { id: 8, includeCover: size });
    expect(result).toMatchObject({ ok: true, value: { coverImage: { state: "shown", cover: JPEG } } });
    expect(server.coverSizes).toEqual([size]);
  });

  it("asks for no cover and reports none unless one is asked for", async () => {
    const server = testLibrary();
    const result = await getBook(over(server), { id: 8 });
    expect(result.ok && result.value.coverImage).toBeUndefined();
    expect(server.coverCalls).toEqual([]);
  });

  it("asks for no cover of Book 9, which has none", async () => {
    const server = testLibrary();
    const result = await getBook(over(server), { id: 9, includeCover: "thumbnail" });
    expect(result).toMatchObject({ ok: true, value: { coverImage: { state: "none" } } });
    expect(server.coverCalls).toEqual([]);
  });

  it("gives the details when the cover cannot be fetched", async () => {
    const server = testLibrary();
    server.failCoverWith({ code: "timeout", retryable: true, url: "http://localhost:8080", attempts: 3 });
    const result = await getBook(over(server), { id: 8, includeCover: "thumbnail" });
    expect(result).toMatchObject({ ok: true, value: { book: { id: 8 }, coverImage: { state: "unavailable" } } });
  });

  it("says none when Calibre answers the request with no cover", async () => {
    const server = new FakeContentServer({
      info: { libraries: [library], defaultLibraryId: library.id, calibreVersion: aCalibreVersion("9.20.0") },
      books: { [library.id]: [aBook({ id: 8 })] },
    });
    const result = await getBook(over(server), { id: 8, includeCover: "large" });
    expect(result).toMatchObject({ ok: true, value: { coverImage: { state: "none" } } });
  });
});

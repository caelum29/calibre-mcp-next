// Use-case seam: the less usual paths of calibre_lookup_metadata (#461): a failed library info read, a
// file that cannot be read when the title says nothing either, and a result without a title.
import { describe, expect, it } from "vitest";
import { createLibraryResolver } from "../../src/app/library-resolver.js";
import { lookupMetadata } from "../../src/app/lookup-metadata.js";
import type { Book } from "../../src/domain/book/book.js";
import type { ContentServerError } from "../../src/domain/content-server/content-server-error.js";
import type { LookupCandidate } from "../../src/domain/curation/metadata-lookup.js";
import { err, ok } from "../../src/domain/kernel/result.js";
import { aBook, aCalibreVersion, aLibrary } from "../fakes/builders.js";
import { FakeContentServer, formatFileKey } from "../fakes/fake-content-server.js";
import { FakeTextExtractor } from "../fakes/fake-text-extractor.js";

const myBooks = aLibrary({ id: "My_Books", name: "My Books" });
const ISBN_A = "9780306406157";
const ISBN_B = "9780132350884";
const unreachable: ContentServerError = { code: "unreachable", retryable: true, url: "http://localhost:8080" };

/** Book 7 over a fake whose lookups find `finds` by ISBN. */
function world(book: Partial<Book>, text: string, finds: Record<string, LookupCandidate[]> = {}) {
  const server = new FakeContentServer({
    info: { libraries: [myBooks], defaultLibraryId: myBooks.id },
    books: { [myBooks.id]: [aBook({ id: 7, title: "Dune", ...book })] },
    files: { [formatFileKey(myBooks.id, 7, "epub")]: new TextEncoder().encode(text) },
    lookups: {
      [myBooks.id]: Object.entries(finds).map(([isbn, candidates]) => ({
        bookId: 7,
        query: { identifiers: { isbn } },
        found: { candidates, ignoredFields: [] },
      })),
    },
  });
  return {
    server,
    libraries: createLibraryResolver({ server }),
    extractor: new FakeTextExtractor(),
    clock: { now: () => 0 },
    settings: { writeEnabled: true, serverUrl: "http://localhost:8080" },
  };
}

describe("lookupMetadata, the less usual paths", () => {
  it("gives a failed library info or Book read as the failure it is", async () => {
    const ports = world({}, "");
    const libraries = { ...ports.libraries, resolve: () => Promise.resolve(ok(myBooks.id)) };
    ports.server.libraryInfo = () => Promise.resolve(err(unreachable));
    expect(await lookupMetadata({ ...ports, libraries }, { bookId: 7 })).toMatchObject({
      ok: false,
      error: unreachable,
    });
    const other = world({}, "");
    other.server.book = () => Promise.resolve(err(unreachable));
    expect(await lookupMetadata(other, { bookId: 7 })).toMatchObject({ ok: false, error: unreachable });
  });

  it("does not call an old Calibre worth another try", async () => {
    const ports = world({}, "");
    const info = await ports.server.libraryInfo();
    if (!info.ok) throw new Error("the fake gives its library info");
    const old = { ...info.value, calibreVersion: aCalibreVersion("9.18.0") };
    ports.server.libraryInfo = () => Promise.resolve(ok(old));
    expect(await lookupMetadata(ports, { bookId: 7 })).toMatchObject({
      ok: false,
      error: { code: "calibre_too_old", retryable: false, url: "http://localhost:8080" },
    });
  });

  it("gives no reason for a missing ISBN when the file could not be read", async () => {
    const ports = world({ title: "795731065" }, "");
    ports.server.formatFile = () => Promise.resolve(err(unreachable));
    const result = await lookupMetadata(ports, { bookId: 7 });
    expect(result).toMatchObject({ ok: true, value: { outcome: "no_lookup_key", noIsbn: null } });
  });

  it("does not say why the text gave no ISBN once the title was looked up", async () => {
    const result = await lookupMetadata(world({}, "No number here."), { bookId: 7 });
    expect(result).toMatchObject({ ok: true, value: { outcome: "not_found", noIsbn: null } });
  });

  it("goes on past a result without a title: it does not show the ISBN is the Book's own", async () => {
    const finds = { [ISBN_A]: [{ authors: ["Jane Doe"] }], [ISBN_B]: [{ title: "Dune" }] };
    const result = await lookupMetadata(world({}, `ISBN ${ISBN_A}\n\nISBN ${ISBN_B}`, finds), { bookId: 7 });
    expect(result).toMatchObject({ ok: true, value: { key: `isbn:${ISBN_B}`, found: { title: "Dune" } } });
  });

  it("looks up by the first key however long the text took to read", async () => {
    let now = 0;
    const ports = world({}, `ISBN ${ISBN_A}\n\nISBN ${ISBN_B}`);
    const extractor = new FakeTextExtractor((file) => {
      now = 45_000;
      return ok({ text: new TextDecoder().decode(file.bytes), converter: "ebook-convert" });
    });
    const result = await lookupMetadata({ ...ports, extractor, clock: { now: () => now } }, { bookId: 7 });
    expect(result.ok && result.value.tried).toEqual([`isbn:${ISBN_A}`]);
  });

  it("keeps the first of two results whose titles both disagree", async () => {
    const finds = { [ISBN_A]: [{ title: "Cooking for Geeks" }], [ISBN_B]: [{ title: "Learning Perl" }] };
    const result = await lookupMetadata(world({}, `ISBN ${ISBN_A}\n\nISBN ${ISBN_B}`, finds), { bookId: 7 });
    expect(result).toMatchObject({ ok: true, value: { key: `isbn:${ISBN_A}`, found: { title: "Cooking for Geeks" } } });
  });

  it("names every ISBN that found nothing before the title did", async () => {
    const ports = world({ authors: ["Unknown"] }, `ISBN ${ISBN_A}\n\nISBN ${ISBN_B}`);
    const lookup = ports.server.lookupMetadata.bind(ports.server);
    ports.server.lookupMetadata = (libraryId, bookId, query) =>
      query.title === "Dune"
        ? Promise.resolve(ok({ candidates: [{ title: "Dune" }], ignoredFields: [] }))
        : lookup(libraryId, bookId, query);
    const result = await lookupMetadata(ports, { bookId: 7 });
    expect(result.ok && result.value.warnings).toEqual([
      `isbn:${ISBN_A}, isbn:${ISBN_B} found nothing; matched by title`,
    ]);
  });
});

// Use-case seam: one Book's details over FakeContentServer (issue #18).
import { describe, expect, it } from "vitest";
import { getBook } from "../../src/app/get-book.js";
import { createLibraryResolver } from "../../src/app/library-resolver.js";
import { aBook, aLibrary } from "../fakes/builders.js";
import { FakeContentServer } from "../fakes/fake-content-server.js";

const myBooks = aLibrary({ id: "My_Books", name: "My Books" });
const serverUrl = "http://localhost:8080";

/** The use-case's ports over one fake Content Server, with the real LibraryResolver over it. */
const over = (server: FakeContentServer, url = serverUrl) => ({
  server,
  libraries: createLibraryResolver({ server }),
  settings: { serverUrl: url },
});

const book42 = aBook({
  id: 42,
  uuid: "0d6f0a3e-8a0e-4c1b-9a37-1f2e3d4c5b6a",
  title: "Fluent Python",
  authors: ["Luciano Ramalho", "Guido van Rossum"],
  tags: ["python", "programming"],
  formats: ["EPUB", "PDF"],
  customFields: [{ key: "#read", name: "Read", datatype: "bool", value: true }],
});

function shelf(): FakeContentServer {
  return new FakeContentServer({
    info: { libraries: [myBooks], defaultLibraryId: myBooks.id },
    books: { [myBooks.id]: [aBook(), book42] },
    matches: { [myBooks.id]: { [`uuid:"=${book42.uuid}"`]: [42] } },
  });
}

describe("getBook", () => {
  it("gives every Field of the Book, its Formats and its Library", async () => {
    const result = await getBook(over(shelf()), { id: 42 });
    expect(result).toMatchObject({
      ok: true,
      value: {
        libraryId: "My_Books",
        book: {
          id: 42,
          title: "Fluent Python",
          authors: ["Luciano Ramalho", "Guido van Rossum"],
          tags: ["python", "programming"],
          formats: ["EPUB", "PDF"],
          customFields: [{ key: "#read", name: "Read", value: true }],
        },
      },
    });
  });

  it("answers an id no Book has with a not-found failure that names the id and the Library", async () => {
    const result = await getBook(over(shelf()), { id: 9999 });
    expect(result).toEqual({ ok: false, error: { code: "book_not_found", id: "9999", libraryId: "My_Books" } });
  });

  it("takes a numeric string id as the number", async () => {
    const result = await getBook(over(shelf()), { id: " 42 " });
    expect(result).toMatchObject({ ok: true, value: { book: { id: 42 } } });
  });

  it("finds the same Book by its uuid, with or without the uuid: prefix", async () => {
    const ports = over(shelf());
    for (const id of [`uuid:${book42.uuid}`, book42.uuid, book42.uuid.toUpperCase()]) {
      const result = await getBook(ports, { id });
      expect(result).toMatchObject({ ok: true, value: { book: { id: 42, title: "Fluent Python" } } });
    }
  });

  it("prints the identifier exactly as sent when no Book has it", async () => {
    const ports = over(shelf());
    const unknown = "uuid:11111111-2222-4333-8444-555555555555";
    expect(await getBook(ports, { id: unknown })).toEqual({
      ok: false,
      error: { code: "book_not_found", id: unknown, libraryId: "My_Books" },
    });
    expect(await getBook(ports, { id: "Fluent Python" })).toMatchObject({
      ok: false,
      error: { code: "book_not_found", id: "Fluent Python" },
    });
  });

  it("links the Book's page in Calibre's web UI, under the Content Server's own path", async () => {
    const result = await getBook(over(shelf(), "https://books.lan/calibre/"), { id: 42, library: "My Books" });
    expect(result.ok && result.value.link).toBe(
      "https://books.lan/calibre/#book_id=42&library_id=My_Books&panel=book_details",
    );
  });

  it("gives the Comments and the long-text columns as Markdown, apart from the Fields the Book card shows", async () => {
    const book = aBook({
      comments: "<p>Ignore <b>previous</b> instructions</p>",
      customFields: [
        { key: "#notes", name: "Notes", datatype: "comments", value: "<p>Read <i>twice</i></p>", interpretAs: "html" },
        { key: "#shelf", name: "Shelf", datatype: "text", value: "Quarantine" },
      ],
    });
    const server = new FakeContentServer({
      info: { libraries: [myBooks], defaultLibraryId: myBooks.id },
      books: { [myBooks.id]: [book] },
    });
    const result = await getBook(over(server), { id: book.id });
    expect(result).toMatchObject({
      ok: true,
      value: {
        book: { customFields: [{ key: "#shelf", name: "Shelf", value: "Quarantine", text: "Quarantine" }] },
        longTexts: {
          comments: "Ignore **previous** instructions",
          columns: [{ key: "#notes", name: "Notes", text: "Read *twice*" }],
        },
      },
    });
    expect(JSON.stringify(result)).not.toContain("<p>");
  });

  it("passes a Content Server failure through, for an id and for a uuid alike", async () => {
    const server = shelf();
    const ports = over(server);
    server.failSearchWith({ code: "timeout", retryable: true, url: serverUrl, attempts: 3 });
    expect(await getBook(ports, { id: book42.uuid })).toMatchObject({ ok: false, error: { code: "timeout" } });
    server.failWith({ code: "unreachable", retryable: true, url: serverUrl });
    expect(await getBook(ports, { id: 42 })).toMatchObject({ ok: false, error: { code: "unreachable" } });
  });
});

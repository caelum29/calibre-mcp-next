// Use-case seam of #183: getBook's download links and Data files over FakeContentServer. Data files
// Calibre cannot list (too old, refused) are left out without failing the call.
import { describe, expect, it } from "vitest";
import { getBook } from "../../src/app/get-book.js";
import { createLibraryResolver } from "../../src/app/library-resolver.js";
import { withoutCoverQuery } from "../../src/domain/book/book-files.js";
import type { ContentServerError } from "../../src/domain/content-server/content-server-error.js";
import { aBook, aCalibreVersion, aLibrary } from "../fakes/builders.js";
import { FakeContentServer } from "../fakes/fake-content-server.js";

const library = aLibrary({ id: "test-library", name: "test-library" });
const serverUrl = "http://localhost:8080";
const get = (format: string, id: number) => `${serverUrl}/get/${format}/${id}/test-library`;

/** Books 8 (EPUB and PDF), 9 (no cover), 10 (PDF only) and 12 (a Data file), on Calibre `version`. */
function testLibrary(version = "9.20.0"): FakeContentServer {
  return new FakeContentServer({
    info: { libraries: [library], defaultLibraryId: library.id, calibreVersion: aCalibreVersion(version) },
    books: {
      [library.id]: [
        aBook({ id: 8, formats: ["EPUB", "PDF"] }),
        aBook({ id: 9, formats: ["EPUB"] }),
        aBook({ id: 10, formats: ["PDF"] }),
        aBook({ id: 12, formats: ["PDF"] }),
      ],
    },
    matches: { [library.id]: { [withoutCoverQuery(9)]: [9] } },
    dataFiles: { [library.id]: { 12: [{ name: "errata.txt", size: 111 }] } },
  });
}

const over = (server: FakeContentServer) => ({
  server,
  libraries: createLibraryResolver({ server }),
  settings: { serverUrl },
});

describe("getBook: download links", () => {
  it("links each Format of Book 8 and its cover", async () => {
    const result = await getBook(over(testLibrary()), { id: 8 });
    expect(result).toMatchObject({
      ok: true,
      value: {
        downloads: [
          { format: "EPUB", url: get("EPUB", 8) },
          { format: "PDF", url: get("PDF", 8) },
        ],
        cover: get("cover", 8),
      },
    });
  });

  it("gives Book 10, PDF only, one PDF link and a cover link", async () => {
    const result = await getBook(over(testLibrary()), { id: 10 });
    expect(result).toMatchObject({
      ok: true,
      value: { downloads: [{ format: "PDF", url: get("PDF", 10) }], cover: get("cover", 10) },
    });
  });

  it("gives no cover link to Book 9, which Calibre finds among the Books without a cover", async () => {
    const result = await getBook(over(testLibrary()), { id: 9 });
    expect(result).toMatchObject({ ok: true, value: { cover: null } });
  });

  it("passes a failure of the cover search through, as any other Content Server failure", async () => {
    const server = testLibrary();
    server.failSearchWith({ code: "timeout", retryable: true, url: serverUrl, attempts: 3 });
    const result = await getBook(over(server), { id: 8 });
    expect(result).toMatchObject({ ok: false, error: { code: "timeout" } });
  });
});

describe("getBook: Data files", () => {
  it("lists Book 12's Data file by name and size", async () => {
    const result = await getBook(over(testLibrary()), { id: 12 });
    expect(result).toMatchObject({ ok: true, value: { dataFiles: [{ name: "errata.txt", size: 111 }] } });
  });

  it("gives an empty list for a Book without Data files", async () => {
    const result = await getBook(over(testLibrary()), { id: 8 });
    expect(result).toMatchObject({ ok: true, value: { dataFiles: [] } });
  });

  it.each(["9.18", "9.18.1", "9.20.0"])("lists them on Calibre %s", async (version) => {
    const result = await getBook(over(testLibrary(version)), { id: 12 });
    expect(result).toMatchObject({ ok: true, value: { dataFiles: [{ name: "errata.txt" }] } });
  });

  it.each(["7.22", "6.29.0"])("leaves them out on Calibre %s without asking for them", async (version) => {
    const server = testLibrary(version);
    const result = await getBook(over(server), { id: 12 });
    expect(result).toMatchObject({ ok: true, value: { book: { id: 12 }, dataFiles: null } });
    expect(server.dataFileCalls).toEqual([]);
  });

  // the ticket's Example 2: the gate is 9.18, though Calibre 7.23 can list them (decided with Artem, 2026-12-07)
  it("leaves them out on Calibre 9.17 without asking for them", async () => {
    const server = testLibrary("9.17");
    const result = await getBook(over(server), { id: 12 });
    expect(result).toMatchObject({ ok: true, value: { dataFiles: null } });
    expect(server.dataFileCalls).toEqual([]);
  });

  it("asks for them when the Calibre version is unknown", async () => {
    const server = new FakeContentServer({
      info: { libraries: [library], defaultLibraryId: library.id, calibreVersion: "unknown" },
      books: { [library.id]: [aBook({ id: 12 })] },
      dataFiles: { [library.id]: { 12: [{ name: "errata.txt", size: 111 }] } },
    });
    const result = await getBook(over(server), { id: 12 });
    expect(result).toMatchObject({ ok: true, value: { dataFiles: [{ name: "errata.txt", size: 111 }] } });
  });

  it.each<ContentServerError>([
    { code: "login_required", retryable: false, url: serverUrl },
    { code: "write_access_denied", retryable: false, url: serverUrl, reason: "Anonymous users are not allowed" },
    { code: "bad_response", retryable: false, url: serverUrl, status: 404 },
    { code: "timeout", retryable: true, url: serverUrl, attempts: 3 },
  ])("leaves them out when Calibre answers the request with $code, and the details still come", async (error) => {
    const server = testLibrary();
    server.failDataFilesWith(error);
    const result = await getBook(over(server), { id: 12 });
    expect(result).toMatchObject({ ok: true, value: { book: { id: 12 }, dataFiles: null } });
  });
});

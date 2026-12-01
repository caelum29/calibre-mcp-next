// Use-case seam (#24, ported from calibre-mcp's calibre_open_book): a Widget's Open button opens the
// Book in the local Calibre viewer through its calibre:// URL, in the Format asked for or the first one.
import { describe, expect, it } from "vitest";
import { createLibraryResolver } from "../../src/app/library-resolver.js";
import { openInViewer } from "../../src/app/open-in-viewer.js";
import { aBook, aLibrary } from "../fakes/builders.js";
import { FakeBookViewer } from "../fakes/fake-book-viewer.js";
import { FakeContentServer } from "../fakes/fake-content-server.js";

const myBooks = aLibrary({ id: "My_Books", name: "My Books" });

function shelf(): FakeContentServer {
  return new FakeContentServer({
    info: { libraries: [myBooks], defaultLibraryId: myBooks.id },
    books: { [myBooks.id]: [aBook({ id: 42, formats: ["EPUB", "PDF"] }), aBook({ id: 7, formats: [] })] },
  });
}

function over(server = shelf(), viewer = new FakeBookViewer()) {
  return { ports: { server, libraries: createLibraryResolver({ server }), viewer }, viewer };
}

describe("openInViewer", () => {
  it("opens the Book's first Format in the Calibre viewer when no Format is asked for", async () => {
    const { ports, viewer } = over();
    const result = await openInViewer(ports, { bookId: 42, library: "My_Books" });
    expect(result).toEqual({
      ok: true,
      value: { libraryId: "My_Books", bookId: 42, format: "EPUB", url: "calibre://view-book/My_Books/42/EPUB" },
    });
    expect(viewer.opened).toEqual(["calibre://view-book/My_Books/42/EPUB"]);
  });

  it("opens the Format asked for, in any case", async () => {
    const { ports, viewer } = over();
    await openInViewer(ports, { bookId: 42, library: "My_Books", format: "pdf" });
    expect(viewer.opened).toEqual(["calibre://view-book/My_Books/42/PDF"]);
  });

  it("refuses a Format the Book lacks, naming the ones it has, and opens nothing", async () => {
    const { ports, viewer } = over();
    const result = await openInViewer(ports, { bookId: 42, library: "My_Books", format: "MOBI" });
    expect(result).toEqual({
      ok: false,
      error: { code: "format_not_found", bookId: 42, format: "MOBI", formats: ["EPUB", "PDF"], libraryId: "My_Books" },
    });
    expect(viewer.opened).toEqual([]);
  });

  it("refuses a Book with no Format to open", async () => {
    const { ports } = over();
    const result = await openInViewer(ports, { bookId: 7, library: "My_Books" });
    expect(result).toMatchObject({ ok: false, error: { code: "format_not_found", bookId: 7, formats: [] } });
  });

  it("answers an id no Book has with book_not_found", async () => {
    const { ports } = over();
    const result = await openInViewer(ports, { bookId: 404, library: "My_Books" });
    expect(result).toEqual({ ok: false, error: { code: "book_not_found", id: "404", libraryId: "My_Books" } });
  });

  it("says why when the viewer cannot be launched", async () => {
    const viewer = new FakeBookViewer();
    viewer.failWith("open exited with code 1");
    const { ports } = over(shelf(), viewer);
    const result = await openInViewer(ports, { bookId: 42, library: "My_Books" });
    expect(result).toEqual({
      ok: false,
      error: { code: "viewer_unavailable", reason: "open exited with code 1", libraryId: "My_Books" },
    });
  });
});

describe("openInViewer failures and Libraries (#24 survivors)", () => {
  it("opens a Book of the Library the call names, not the default one", async () => {
    const work = aLibrary({ id: "Work", name: "Work" });
    const server = new FakeContentServer({
      info: { libraries: [myBooks, work], defaultLibraryId: myBooks.id },
      books: { [work.id]: [aBook({ id: 42, formats: ["EPUB"] })] },
    });
    const { ports, viewer } = over(server);
    await openInViewer(ports, { bookId: 42, library: "Work" });
    expect(viewer.opened).toEqual(["calibre://view-book/Work/42/EPUB"]);
  });

  it("refuses a Library the Content Server does not serve, opening nothing", async () => {
    const { ports, viewer } = over();
    const result = await openInViewer(ports, { bookId: 42, library: "Nope" });
    expect(result).toMatchObject({ ok: false, error: { code: "library_not_found" } });
    expect(viewer.opened).toEqual([]);
  });

  it("fails with the Library named when the Content Server cannot give the Book", async () => {
    const server = shelf();
    server.failBookWith({ code: "timeout", retryable: true, url: "http://x", attempts: 1 });
    const { ports, viewer } = over(server);
    const result = await openInViewer(ports, { bookId: 42, library: "My_Books" });
    expect(result).toEqual({
      ok: false,
      error: { code: "timeout", retryable: true, url: "http://x", attempts: 1, libraryId: "My_Books" },
    });
    expect(viewer.opened).toEqual([]);
  });
});

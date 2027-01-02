// Use-case seam (#716, ADR-0051): what calibre_reader reads for a Handle, and how it fails: a file that
// changed or lost its bytes, a Book that is gone, a Content Server that does not answer, a cover that
// cannot be had.
import { describe, expect, it } from "vitest";
import { createBookTextSource } from "../../src/app/book-text.js";
import { readerData, type ReaderDataPorts } from "../../src/app/reader-data.js";
import type { ContentServerError } from "../../src/domain/content-server/content-server-error.js";
import { err, ok } from "../../src/domain/kernel/result.js";
import { issueReaderHandle } from "../../src/domain/widget/reader-handle.js";
import { aBook, aLibrary } from "../fakes/builders.js";
import { FakeBookTextSource } from "../fakes/fake-book-text-source.js";
import { coverKey, FakeContentServer } from "../fakes/fake-content-server.js";
import { FakeFigureSourceReader } from "../fakes/fake-figure-source-reader.js";
import { FakeOutlineSourceReader } from "../fakes/fake-outline-source-reader.js";
import { FakeSigner } from "../fakes/fake-signer.js";
import { FakeTextExtractor } from "../fakes/fake-text-extractor.js";
import { InMemoryTextCache } from "../fakes/in-memory-text-cache.js";
import { ManualClock } from "../fakes/manual-clock.js";

const myBooks = aLibrary({ id: "My_Books", name: "My Books" });
const file = { libraryId: "My_Books", bookId: 42, format: "PDF" };
const signer = new FakeSigner();

const down: ContentServerError = { code: "unreachable", retryable: true, url: "http://localhost:8080" };

function shelf(bytes = new Uint8Array([1, 2, 3])): FakeContentServer {
  return new FakeContentServer({
    info: { libraries: [myBooks], defaultLibraryId: myBooks.id },
    books: { [myBooks.id]: [aBook({ id: 42, title: "Fluent Python", formats: ["PDF"] })] },
    files: { "My_Books/42/PDF": bytes },
    covers: { [coverKey(myBooks.id, 42)]: { bytes: new Uint8Array([9]), mimeType: "image/jpeg" } },
  });
}

/** The ports over `server`, and the Handle of its PDF as calibre_show_book issues it. */
async function over(server = shelf(), pdf = "One\fTwo\f", opened: { offset?: number } = {}) {
  const served = await server.formatRange(file, { start: 0, length: 1 });
  const version = served.ok ? served.value.version : '"none"';
  const handle = issueReaderHandle(signer, { ...file, version, page: 1, ...opened });
  const texts = new FakeBookTextSource({ "My_Books/42": { pdf } });
  const ports: ReaderDataPorts = { server, texts, signer };
  return { ports, server, handle };
}

describe("readerData", () => {
  it("names the Library and the Book of the Handle on a Content Server failure", async () => {
    const { ports, server, handle } = await over();
    server.failWith(down);
    expect(await readerData(ports, { handle })).toEqual(err({ ...down, libraryId: "My_Books", bookId: 42 }));
  });

  it("says the file changed when it has no bytes left", async () => {
    const { ports, handle } = await over(shelf(new Uint8Array()));
    expect(await readerData(ports, { handle })).toEqual(
      err({ code: "invalid_handle", reason: "file_changed", libraryId: "My_Books", bookId: 42 }),
    );
  });

  it("answers book_not_found for a Book gone between the file's answer and its own", async () => {
    const { ports, server, handle } = await over();
    server.book = () => Promise.resolve(ok(undefined));
    expect(await readerData(ports, { handle })).toEqual(
      err({ code: "book_not_found", id: "42", libraryId: "My_Books", bookId: 42 }),
    );
  });

  it("passes on a failure to read the Book's details", async () => {
    const { ports, server, handle } = await over();
    server.book = () => Promise.resolve(err(down));
    expect(await readerData(ports, { handle })).toEqual(err({ ...down, libraryId: "My_Books", bookId: 42 }));
  });

  it("asks Calibre for one byte of the file, to learn its size and version", async () => {
    const { ports, server, handle } = await over();
    const served = server.formatRange.bind(server);
    const asked: object[] = [];
    server.formatRange = (which, range) => {
      asked.push(range);
      return served(which, range);
    };
    await readerData(ports, { handle });
    expect(asked).toEqual([{ start: 0, length: 1 }]);
  });

  it("goes without a cover that cannot be had", async () => {
    const { ports, server, handle } = await over();
    server.failCoverWith(down);
    expect(await readerData(ports, { handle })).toMatchObject({ ok: true, value: { cover: null, pageCount: 2 } });
  });
});

describe("readerData on a PDF whose Book text has no page breaks (#971)", () => {
  const prose = "The keeper counted the ships that passed in the night.\n".repeat(20);
  const unpaged = `Chapter 1\n${prose}\nChapter 2\n${prose}`;

  // a Handle with an offset was issued while the Book text still had its page breaks
  it.each([{ opened: {} }, { opened: { offset: 30 } }])(
    "knows no pages, sections, section or offset share, opened at $opened",
    async ({ opened }) => {
      const { ports, handle } = await over(shelf(), unpaged, opened);
      expect(await readerData(ports, { handle })).toMatchObject({
        ok: true,
        value: {
          pageCount: null,
          pageStarts: [],
          sections: [],
          section: null,
          sectionIndex: null,
          offsetShare: null,
          page: 1,
        },
      });
    },
  );

  it("counts the one page of a text that ends in its page break", async () => {
    const { ports, handle } = await over(shelf(), "One page.\f");
    expect(await readerData(ports, { handle })).toMatchObject({ ok: true, value: { pageCount: 1, pageStarts: [0] } });
  });
});

describe("readerData, a Book that lost its PDF (#867)", () => {
  // the PDF goes between the file's answer and the Book text, so the file is still served
  it("draws nothing of another Format's text", async () => {
    const server = new FakeContentServer({
      info: { libraries: [myBooks], defaultLibraryId: myBooks.id },
      books: { [myBooks.id]: [aBook({ id: 42, formats: ["PDF", "EPUB"] })] },
      files: { "My_Books/42/PDF": new Uint8Array([1]), "My_Books/42/EPUB": new TextEncoder().encode("One\fTwo\f") },
    });
    const { handle } = await over(server, "One\fTwo\f", { offset: 0 });
    const lookUp = server.book.bind(server);
    server.book = async (libraryId, id) => {
      const book = await lookUp(libraryId, id);
      return book.ok && book.value ? ok({ ...book.value, formats: ["EPUB"] }) : book;
    };
    const texts = createBookTextSource({
      clock: new ManualClock(),
      server,
      figures: new FakeFigureSourceReader(),
      extractor: new FakeTextExtractor(),
      reader: new FakeOutlineSourceReader(),
      cache: new InMemoryTextCache(),
    });
    expect(await readerData({ server, texts, signer }, { handle })).toMatchObject({
      ok: true,
      value: { format: "PDF", pageCount: null, pageStarts: [], sections: [], quote: null },
    });
    expect(server.downloads).toEqual([]);
  });
});

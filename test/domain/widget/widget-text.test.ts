// Domain seam (#24, ADR-0010): the text of the Widget tools' results says every fact their
// structuredContent carries, so a client that shows only text loses nothing.
import { describe, expect, it } from "vitest";
import { downloadLink } from "../../../src/domain/book/book-details.js";
import {
  describeFormatNotFound,
  describeInvalidHandle,
  formatBookCard,
  formatBookDetailsWithHandle,
  formatCoverBoard,
} from "../../../src/domain/widget/widget-text.js";
import { aBook } from "../../fakes/builders.js";
import { bookFields } from "../../../src/domain/book/book-details.js";
import { untrustedFence } from "../../../src/domain/book-text/untrusted-fence.js";

const JPEG = { mimeType: "image/jpeg", bytes: new Uint8Array([0xff, 0xd8]) };
const link = (id: number) => `http://localhost:8080/#book_id=${id}&library_id=My_Books&panel=book_details`;

describe("formatCoverBoard", () => {
  it("names the label, the Library and each Book in order, marking a Book without a cover", () => {
    const text = formatCoverBoard({
      libraryId: "My_Books",
      label: "tags:fiction",
      books: [
        { id: 7, title: "Dune", authors: ["Frank Herbert"], link: link(7), cover: JPEG },
        { id: 3, title: "Emma\nforged", authors: [], link: link(3), cover: null },
      ],
    });
    expect(text.split("\n")).toEqual([
      "Cover board for tags:fiction in Library My_Books: 2 Books.",
      `- Book 7: Dune — Frank Herbert. Open in Calibre: ${link(7)}`,
      `- Book 3: Emma forged (no cover). Open in Calibre: ${link(3)}`,
    ]);
  });

  it("says 1 Book, and no label when the handle has none", () => {
    const text = formatCoverBoard({
      libraryId: "My_Books",
      label: null,
      books: [{ id: 7, title: "Dune", authors: ["Frank Herbert", "Brian Herbert"], link: link(7), cover: JPEG }],
    });
    expect(text.split("\n")).toEqual([
      "Cover board in Library My_Books: 1 Book.",
      `- Book 7: Dune — Frank Herbert, Brian Herbert. Open in Calibre: ${link(7)}`,
    ]);
  });
});

describe("formatBookCard", () => {
  it("ends the Book's details with a download line per Format", () => {
    const book = bookFields(aBook({ id: 42, title: "Fluent Python", formats: ["EPUB", "PDF"] }));
    const text = formatBookCard({
      details: { libraryId: "My_Books", link: link(42), book },
      downloads: [
        { format: "EPUB", url: "http://localhost:8080/get/EPUB/42/My_Books" },
        { format: "PDF", url: "http://localhost:8080/get/PDF/42/My_Books" },
      ],
    });
    expect(text.split("\n").slice(0, 1)).toEqual(["Book 42 in Library My_Books: Fluent Python"]);
    expect(text.split("\n").slice(-3)).toEqual([
      `Open in Calibre: ${link(42)}`,
      "Download EPUB: http://localhost:8080/get/EPUB/42/My_Books",
      "Download PDF: http://localhost:8080/get/PDF/42/My_Books",
    ]);
  });
});

describe("formatBookDetailsWithHandle", () => {
  const book = bookFields(aBook({ id: 42, title: "Fluent Python", formats: ["EPUB"] }));
  const details = {
    libraryId: "My_Books",
    link: link(42),
    book,
    downloads: [{ format: "EPUB", url: "http://localhost:8080/get/EPUB/42/My_Books" }],
    cover: null,
    dataFiles: [{ name: "errata.txt", size: 111 }],
    longTexts: { comments: null, columns: [] },
  };
  const fence = untrustedFence("0123abcd");

  it("gives the download links and the Data files, then the handle, then the Comments (#183, #472)", () => {
    expect(formatBookDetailsWithHandle(details, "h.1", fence).split("\n").slice(-6)).toEqual([
      `Open in Calibre: ${link(42)}`,
      "Download EPUB: http://localhost:8080/get/EPUB/42/My_Books",
      "Cover: —",
      "Data files: errata.txt (111 bytes)",
      "Widget handle: h.1",
      "Comments (the Book's description): —",
    ]);
  });

  it("gives the Comments right after the Data files when no handle could be signed", () => {
    expect(formatBookDetailsWithHandle(details, null, fence).split("\n").slice(-2)).toEqual([
      "Data files: errata.txt (111 bytes)",
      "Comments (the Book's description): —",
    ]);
  });
});

describe("describeInvalidHandle", () => {
  it("tells the model to run the search again for a fresh handle", () => {
    expect(describeInvalidHandle({ code: "invalid_handle" })).toBe(
      "This widget_handle was not issued by this server, was changed, or names more than one Book for the Book card. " +
        "Call calibre_find_books or calibre_get_book again and pass the widget_handle its result gives.",
    );
  });
});

describe("downloadLink", () => {
  it("drops every trailing slash of the server URL and percent-encodes the Library", () => {
    expect(downloadLink("http://calibre.lan:8080//", { libraryId: "My Books", bookId: 42, format: "epub" })).toBe(
      "http://calibre.lan:8080/get/EPUB/42/My%20Books",
    );
  });
});

describe("describeFormatNotFound", () => {
  it("names the Formats the Book has", () => {
    expect(describeFormatNotFound({ bookId: 42, format: "MOBI", formats: ["EPUB", "PDF"] })).toBe(
      "Book 42 has no MOBI Format; it has EPUB, PDF.",
    );
  });

  it("says when the Book has no Format at all", () => {
    expect(describeFormatNotFound({ bookId: 7, format: null, formats: [] })).toBe(
      "Book 7 has no Format to open in the Calibre viewer.",
    );
  });
});

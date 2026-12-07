// Domain seam of #183: the download links built from the Content Server URL, never with its login,
// and the text lines of the links and the Data files.
import { describe, expect, it } from "vitest";
import { webUiLink } from "../../../src/domain/book/book-details.js";
import { bookFilesLines, bookLinks, withoutCoverQuery } from "../../../src/domain/book/book-files.js";

const book8 = { libraryId: "test-library", bookId: 8, formats: ["EPUB", "PDF"], hasCover: true };

describe("bookLinks", () => {
  it.each([
    ["http://localhost:8080", "http://localhost:8080"],
    ["http://localhost:8080/", "http://localhost:8080"],
    ["http://user:pass@host:8080", "http://host:8080"],
    ["http://user@host:8080", "http://host:8080"],
    ["https://books.lan/calibre/", "https://books.lan/calibre"],
    ["https://artem:s%40cret@books.lan/calibre", "https://books.lan/calibre"],
  ])("builds from %s a link per Format and the cover's under %s", (serverUrl, base) => {
    expect(bookLinks(serverUrl, book8)).toEqual({
      downloads: [
        { format: "EPUB", url: `${base}/get/EPUB/8/test-library` },
        { format: "PDF", url: `${base}/get/PDF/8/test-library` },
      ],
      cover: `${base}/get/cover/8/test-library`,
    });
  });

  it("gives no cover link to a Book without a cover, and no download link to a Book without a Format", () => {
    expect(bookLinks("http://localhost:8080", { ...book8, formats: [], hasCover: false })).toEqual({
      downloads: [],
      cover: null,
    });
  });

  it("percent-encodes the Library and writes the Format in capitals", () => {
    const links = bookLinks("http://localhost:8080", { ...book8, libraryId: "My Books", formats: ["azw3"] });
    expect(links).toEqual({
      downloads: [{ format: "AZW3", url: "http://localhost:8080/get/AZW3/8/My%20Books" }],
      cover: "http://localhost:8080/get/cover/8/My%20Books",
    });
  });
});

describe("webUiLink", () => {
  it("leaves the login out too", () => {
    expect(webUiLink("https://artem:pw@books.lan/calibre/", "test-library", 8)).toBe(
      "https://books.lan/calibre/#book_id=8&library_id=test-library&panel=book_details",
    );
  });
});

describe("withoutCoverQuery", () => {
  // checked with Calibre 9.20 on a copy of the Test library: it finds Book 9, not Book 8
  it("finds the Book by id among the Books without a cover", () => {
    expect(withoutCoverQuery(9)).toBe("id:9 and cover:false");
  });
});

describe("bookFilesLines", () => {
  const links = bookLinks("http://localhost:8080", book8);

  it("writes a download line per Format, the cover, then the Data files by name and size", () => {
    const dataFiles = [
      { name: "errata.txt", size: 111 },
      { name: "notes/one, two.md", size: 2048 },
    ];
    expect(bookFilesLines({ ...links, dataFiles })).toEqual([
      "Download EPUB: http://localhost:8080/get/EPUB/8/test-library",
      "Download PDF: http://localhost:8080/get/PDF/8/test-library",
      "Cover: http://localhost:8080/get/cover/8/test-library",
      "Data files: errata.txt (111 bytes), notes/one, two.md (2048 bytes)",
    ]);
  });

  it("writes a dash for no cover and no Data files", () => {
    expect(bookFilesLines({ downloads: [], cover: null, dataFiles: [] })).toEqual(["Cover: —", "Data files: —"]);
  });

  it("ends with the cover line when Calibre could not list the Data files", () => {
    expect(bookFilesLines({ ...links, dataFiles: null })).toEqual([
      "Download EPUB: http://localhost:8080/get/EPUB/8/test-library",
      "Download PDF: http://localhost:8080/get/PDF/8/test-library",
      "Cover: http://localhost:8080/get/cover/8/test-library",
    ]);
  });

  it("leaves the Data files line out when Calibre could not list them", () => {
    expect(bookFilesLines({ ...links, dataFiles: null })).not.toContainEqual(expect.stringMatching(/^Data files/));
  });
});

// Use-case seam: calibre_find_isbn over FakeContentServer and a fake converter (#460, ADR-0041): one
// ISBN gives a proposal as ISBN-13, two different ones give candidates and none, an ISBN-10 and its
// ISBN-13 count as one, each outcome without candidates says why, and a stored ISBN is shown.
import { describe, expect, it } from "vitest";
import { findIsbn, type FindIsbnRequest } from "../../src/app/find-isbn.js";
import { createLibraryResolver } from "../../src/app/library-resolver.js";
import type { Book } from "../../src/domain/book/book.js";
import { err } from "../../src/domain/kernel/result.js";
import { aBook, aLibrary } from "../fakes/builders.js";
import { FakeContentServer, formatFileKey } from "../fakes/fake-content-server.js";
import { FakeTextExtractor } from "../fakes/fake-text-extractor.js";
import { ManualClock } from "../fakes/manual-clock.js";

const myBooks = aLibrary({ id: "My_Books", name: "My Books" });
const ISBN_A = "9780306406157"; // its ISBN-10 is 0306406152
const ISBN_B = "9780132350884";

/** One Book whose EPUB holds `text`, and the use-case's ports over it. */
function world(
  text: string,
  over: Partial<Book> = {},
  {
    writeEnabled = true,
    extractor = new FakeTextExtractor(),
  }: { writeEnabled?: boolean; extractor?: FakeTextExtractor } = {},
) {
  const book = aBook({ id: 7, title: "Dune", formats: ["EPUB"], ...over });
  const server = new FakeContentServer({
    info: { libraries: [myBooks], defaultLibraryId: myBooks.id },
    books: { [myBooks.id]: [book] },
    files: { [formatFileKey(myBooks.id, 7, "epub")]: new TextEncoder().encode(text) },
  });
  const ports = {
    server,
    clock: new ManualClock(),
    libraries: createLibraryResolver({ server }),
    extractor,
    settings: { writeEnabled },
  };
  const find = async (request: Partial<FindIsbnRequest> = {}) => {
    const result = await findIsbn(ports, { bookId: 7, ...request });
    if (!result.ok) throw new Error(JSON.stringify(result.error));
    return result.value;
  };
  return { server, extractor, find, ports };
}

describe("findIsbn, the proposal", () => {
  it("proposes the one ISBN as ISBN-13, with whether it was labelled and a snippet", async () => {
    const found = await world(`Dune\nFirst edition. ISBN ${ISBN_A}\nPrinted in Ukraine`).find();
    expect(found).toMatchObject({
      libraryId: "My_Books",
      bookId: 7,
      title: "Dune",
      format: "epub",
      storedIsbn: null,
      outcome: "proposal",
      proposal: { changes: { identifiers: { isbn: ISBN_A } } },
      candidates: [{ isbn: ISBN_A, labeled: true, snippet: `Dune First edition. ISBN ${ISBN_A} Printed in Ukraine` }],
    });
  });

  it("proposes an ISBN-10 printed in the text as its ISBN-13", async () => {
    const found = await world("ISBN 0-306-40615-2").find();
    expect(found.candidates.map((c) => c.isbn)).toEqual(["0306406152"]);
    expect(found.proposal).toEqual({ changes: { identifiers: { isbn: ISBN_A } } });
  });

  it("counts an ISBN-10 and its ISBN-13 as one ISBN", async () => {
    const found = await world(`ISBN ${ISBN_A}\nISBN-10: 0306406152`).find();
    expect(found.candidates.map((c) => c.isbn)).toEqual([ISBN_A, "0306406152"]);
    expect(found.proposal).toEqual({ changes: { identifiers: { isbn: ISBN_A } } });
  });

  it("gives two different ISBNs as candidates and no proposal", async () => {
    const found = await world(`ISBN ${ISBN_A}\n\nOther edition: ISBN ${ISBN_B}`).find();
    expect(found.outcome).toBe("ambiguous");
    expect(found.proposal).toBeNull();
    expect(found.candidates.map((c) => c.isbn)).toEqual([ISBN_A, ISBN_B]);
  });

  it("gives at most five candidates", async () => {
    const isbns = [
      "9780306406157",
      "9780132350884",
      "9781491950357",
      "9781787280137",
      "9780201633610",
      "9780596517748",
    ];
    const found = await world(isbns.map((i) => `ISBN ${i}`).join("\n\n")).find();
    expect(found.candidates.map((c) => c.isbn)).toEqual(isbns.slice(0, 5));
  });

  it("keeps the proposal with the Write gate off, and says so", async () => {
    const off = await world(`ISBN ${ISBN_A}`, {}, { writeEnabled: false }).find();
    expect(off).toMatchObject({ writesOff: true, outcome: "proposal" });
    expect((await world(`ISBN ${ISBN_A}`, {}, { writeEnabled: true }).find()).writesOff).toBe(false);
  });
});

describe("findIsbn, the text read", () => {
  it("downloads the Format the text extraction chooses, with the add path's bound", async () => {
    const { server, extractor, find } = world(`ISBN ${ISBN_A}`, { formats: ["MOBI", "PDF", "EPUB"] });
    await find();
    expect(server.downloads).toEqual([formatFileKey(myBooks.id, 7, "epub")]);
    expect(extractor.bounds).toEqual([{ pages: { first: 20, last: 10 }, timeoutMs: 30_000 }]);
  });
});

describe("findIsbn, no candidates", () => {
  it("says the text has no ISBN", async () => {
    const found = await world("Dune, by Frank Herbert. No number here.").find();
    expect(found).toMatchObject({ outcome: "no_isbn_in_text", candidates: [], proposal: null });
  });

  it("says a scanned PDF has no text layer", async () => {
    const extractor = new FakeTextExtractor(() =>
      err({ code: "no_text_layer", retryable: false, format: "pdf", reason: "likely a scanned/image PDF" }),
    );
    const found = await world("", { formats: ["PDF"] }, { extractor }).find();
    expect(found).toMatchObject({ outcome: "no_text_layer", format: "pdf", candidates: [] });
  });

  it("says a Book with no Format this server can read has none, and downloads nothing", async () => {
    const { server, find } = world("", { formats: ["CBZ"] });
    expect(await find()).toMatchObject({ outcome: "no_readable_format", format: null, candidates: [] });
    expect(server.downloads).toEqual([]);
  });

  it("says a conversion that ran out of time ran out of time", async () => {
    const extractor = new FakeTextExtractor(() =>
      err({ code: "conversion_timeout", retryable: true, format: "epub", seconds: 30 }),
    );
    const found = await world("", {}, { extractor }).find();
    expect(found).toMatchObject({ outcome: "out_of_time", candidates: [] });
  });
});

describe("findIsbn, a Book that stores an ISBN", () => {
  it("shows a stored valid ISBN beside the candidates and proposes the different one", async () => {
    const found = await world(`ISBN ${ISBN_A}`, { identifiers: { isbn: ISBN_B } }).find();
    expect(found).toMatchObject({
      storedIsbn: ISBN_B,
      outcome: "proposal",
      proposal: { changes: { identifiers: { isbn: ISBN_A } } },
    });
  });

  it("proposes nothing when the stored ISBN is the one found, in any form", async () => {
    const same = await world(`ISBN ${ISBN_A}`, { identifiers: { isbn: "0-306-40615-2" } }).find();
    expect(same).toMatchObject({ storedIsbn: "0-306-40615-2", outcome: "already_stored", proposal: null });
    expect(same.candidates).toHaveLength(1);
  });

  it("proposes nothing for a stored valid ISBN when the candidates are ambiguous", async () => {
    const found = await world(`ISBN ${ISBN_A}\nISBN ${ISBN_B}`, { identifiers: { isbn: ISBN_B } }).find();
    expect(found).toMatchObject({ outcome: "ambiguous", proposal: null });
  });

  it("proposes over a stored ISBN that fails its checksum", async () => {
    const found = await world(`ISBN ${ISBN_A}`, { identifiers: { isbn: "9780306406158" } }).find();
    expect(found).toMatchObject({ storedIsbn: "9780306406158", outcome: "proposal" });
  });
});

describe("findIsbn, refusals", () => {
  it("refuses a book_id no Book has", async () => {
    const result = await findIsbn(world("").ports, { bookId: 99 });
    expect(result).toMatchObject({ ok: false, error: { code: "book_not_found" } });
  });
});

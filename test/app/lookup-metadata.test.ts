// Use-case seam: calibre_lookup_metadata over FakeContentServer and a fake converter (#461, ADR-0041):
// which key a Book is looked up by and in what order, the ISBN candidates tried by title agreement, the
// title when an ISBN finds nothing, each warning, how long it keeps trying, and what it says without a result.
import { describe, expect, it } from "vitest";
import { createLibraryResolver } from "../../src/app/library-resolver.js";
import { lookupMetadata } from "../../src/app/lookup-metadata.js";
import type { Book } from "../../src/domain/book/book.js";
import type { ContentServerError } from "../../src/domain/content-server/content-server-error.js";
import type { LookupCandidate, LookupQuery } from "../../src/domain/curation/metadata-lookup.js";
import { err, type Result } from "../../src/domain/kernel/result.js";
import { aBook, aCalibreVersion, aLibrary } from "../fakes/builders.js";
import { FakeContentServer, formatFileKey, type FakeContentServerOptions } from "../fakes/fake-content-server.js";
import { FakeTextExtractor } from "../fakes/fake-text-extractor.js";

const myBooks = aLibrary({ id: "My_Books", name: "My Books" });
const ISBN_A = "9780306406157"; // its ISBN-10 is 0306406152
const ISBN_B = "9780132350884";
const ISBN_C = "9781491950357";

const byIsbn = (isbn: string): LookupQuery => ({ identifiers: { isbn } });
/** The label Calibre's sources are asked with, to key a test's failures by. */
const labelOf = ({ identifiers, title }: LookupQuery): string => identifiers?.["isbn"] ?? title ?? "";

/** A FakeContentServer that records every lookup, takes `seconds` for each and fails the ones named. */
class SlowSources extends FakeContentServer {
  readonly asked: LookupQuery[] = [];
  now = 5_000_000;
  seconds = 1;
  failing: Record<string, ContentServerError> = {};
  /** Called as each lookup ends. */
  onLookup = (): void => undefined;

  override async lookupMetadata(libraryId: string, bookId: number, query: LookupQuery) {
    this.asked.push(query);
    this.now += this.seconds * 1000;
    const failure = this.failing[labelOf(query)];
    const answer = failure === undefined ? await super.lookupMetadata(libraryId, bookId, query) : err(failure);
    this.onLookup();
    return answer;
  }
}

interface World {
  book?: Partial<Book>;
  /** The text of the Book's EPUB. */
  text?: string;
  /** What each lookup finds; one not named finds nothing. */
  finds?: [LookupQuery, ...LookupCandidate[]][];
  ignoredFields?: string[];
  writeEnabled?: boolean;
  options?: FakeContentServerOptions;
  extractor?: FakeTextExtractor;
}

/** Book 7, Dune unless `book` says otherwise, whose EPUB holds `text`. */
function world(w: World = {}) {
  const book = aBook({ id: 7, title: "Dune", authors: ["Frank Herbert"], ...w.book });
  const lookups = (w.finds ?? []).map(([query, ...candidates]) => ({
    bookId: 7,
    query,
    found: { candidates, ignoredFields: w.ignoredFields ?? [] },
  }));
  const server = new SlowSources({
    info: { libraries: [myBooks], defaultLibraryId: myBooks.id },
    books: { [myBooks.id]: [book] },
    files: { [formatFileKey(myBooks.id, 7, "epub")]: new TextEncoder().encode(w.text ?? "No number here.") },
    lookups: { [myBooks.id]: lookups },
    ...w.options,
  });
  const ports = {
    server,
    libraries: createLibraryResolver({ server }),
    extractor: w.extractor ?? new FakeTextExtractor(),
    clock: { now: () => server.now },
    settings: { writeEnabled: w.writeEnabled ?? true, serverUrl: "http://localhost:8080" },
  };
  const run = (request: { bookId?: number; library?: string; signal?: AbortSignal } = {}) =>
    lookupMetadata(ports, { bookId: 7, ...request });
  return { server, run, look: async () => valueOf(await run()) };
}

function valueOf<T, E>(result: Result<T, E>): T {
  if (!result.ok) throw new Error(JSON.stringify(result.error));
  return result.value;
}

const dune: LookupCandidate = { title: "Dune", authors: ["Frank Herbert"], publisher: "Ace" };
const other: LookupCandidate = { title: "Cooking for Geeks", authors: ["Jeff Potter"], publisher: "O'Reilly" };

describe("lookupMetadata, the key", () => {
  it("looks a Book up by its stored ISBN alone, as ISBN-13, and reads no text", async () => {
    const { server, look } = world({
      book: { identifiers: { isbn: "0-306-40615-2" } },
      text: `ISBN ${ISBN_B}`,
      finds: [[byIsbn(ISBN_A), { ...dune, identifiers: { isbn: ISBN_B, google: "g1", amazon: "a1" } }]],
    });
    expect(await look()).toMatchObject({
      libraryId: "My_Books",
      bookId: 7,
      title: "Dune",
      outcome: "proposal",
      key: `isbn:${ISBN_A}`,
      tried: [`isbn:${ISBN_A}`],
      found: { title: "Dune", authors: ["Frank Herbert"], sourceIds: { google: "g1", amazon: "a1" } },
      proposal: { changes: { publisher: "Ace" } },
      warnings: [],
      writesOff: false,
    });
    expect(server.asked).toEqual([byIsbn(ISBN_A)]);
    expect(server.downloads).toEqual([]);
  });

  it("looks up by the ISBN in the text when the stored one fails its checksum", async () => {
    const { server, look } = world({
      book: { identifiers: { isbn: "9780306406158" } },
      text: `ISBN ${ISBN_A}`,
      finds: [[byIsbn(ISBN_A), dune]],
    });
    expect((await look()).key).toBe(`isbn:${ISBN_A}`);
    expect(server.asked).toEqual([byIsbn(ISBN_A)]);
  });

  it("looks up by a usable title and the first real author when the text has no ISBN", async () => {
    const { server, look } = world({
      book: { authors: ["Unknown", "2007", "Frank Herbert", "Kevin J. Anderson"] },
      finds: [[{ title: "Dune", authors: ["Frank Herbert"] }, dune]],
    });
    expect(await look()).toMatchObject({ outcome: "proposal", key: "title:Dune / Frank Herbert", warnings: [] });
    expect(server.asked).toEqual([{ title: "Dune", authors: ["Frank Herbert"] }]);
  });

  // calibre-mcp #549: real titles of its books 1370 and 595
  it.each([
    ["modular-monoliths", "modular monoliths"],
    [
      "Microsoft Word - OWASP Top 10 for Agentic Applications 2026 12.6.docx",
      "OWASP Top 10 for Agentic Applications 2026 12.6",
    ],
  ])("looks the raw file name %j up as the title %j, and warns", async (raw, query) => {
    const { server, look } = world({
      book: { title: raw, authors: ["Unknown"] },
      finds: [[{ title: query }, { title: "Some Real Title", authors: ["Jane Doe"] }]],
    });
    expect(await look()).toMatchObject({
      key: `title:${query}`,
      proposal: { changes: { title: "Some Real Title", authors: ["Jane Doe"] } },
      warnings: [
        `title query "${query}" was derived from the filename-like title "${raw}"; verify the match before applying`,
      ],
    });
    expect(server.asked).toEqual([{ title: query }]);
  });

  it("goes on to the title when the Book's file cannot be read", async () => {
    const { look } = world({
      options: { files: {} },
      finds: [[{ title: "Dune", authors: ["Frank Herbert"] }, dune]],
    });
    expect((await look()).key).toBe("title:Dune / Frank Herbert");
  });

  // calibre-mcp #549: a bare identifier says nothing about the Book
  it.each(["795731065", "B0CZS7H23N", "top.dvi", "Cover"])("has nothing to look %j up by", async (title) => {
    const { server, look } = world({ book: { title, authors: ["Unknown"] } });
    expect(await look()).toMatchObject({
      outcome: "no_lookup_key",
      key: null,
      tried: [],
      found: null,
      proposal: null,
      noIsbn: "no_isbn_in_text",
    });
    expect(server.asked).toEqual([]);
  });
});

describe("lookupMetadata, the ISBNs in the text", () => {
  const text = `ISBN ${ISBN_A}\n\nISBN ${ISBN_B}\n\nISBN ${ISBN_C}`;

  it("tries them in rank order until a result's title agrees with the Book's", async () => {
    const { server, look } = world({
      text,
      finds: [
        [byIsbn(ISBN_A), other],
        [byIsbn(ISBN_B), other, dune],
      ],
    });
    expect(await look()).toMatchObject({
      key: `isbn:${ISBN_B}`,
      tried: [`isbn:${ISBN_A}`, `isbn:${ISBN_B}`],
      found: { title: "Dune" },
      // the source gave no ISBN, so the one that found it, printed in the Book, is proposed
      proposal: { changes: { publisher: "Ace", identifiers: { isbn: ISBN_B } } },
      warnings: [],
    });
    expect(server.asked).toEqual([byIsbn(ISBN_A), byIsbn(ISBN_B)]);
  });

  it("tries an ISBN-10 and its ISBN-13 once", async () => {
    const { server, look } = world({ text: `ISBN ${ISBN_A}\nISBN-10: 0306406152`, finds: [[byIsbn(ISBN_A), other]] });
    await look();
    expect(server.asked).toEqual([byIsbn(ISBN_A)]);
  });

  it("gives the first result with a warning when no title agrees, and does not try the title", async () => {
    const { server, look } = world({ text: `ISBN ${ISBN_A}\n\nISBN ${ISBN_B}`, finds: [[byIsbn(ISBN_A), other]] });
    const found = await look();
    expect(found).toMatchObject({ key: `isbn:${ISBN_A}`, found: { title: "Cooking for Geeks" } });
    expect(found.warnings).toEqual([
      expect.stringContaining('the Book is "Dune" but the lookup found "Cooking for Geeks"'),
    ]);
    expect(server.asked).toEqual([byIsbn(ISBN_A), byIsbn(ISBN_B)]);
  });
});

describe("lookupMetadata, an ISBN that finds nothing (calibre-mcp #593)", () => {
  it("tries the title and says so", async () => {
    const { server, look } = world({
      book: { identifiers: { isbn: ISBN_A } },
      finds: [[{ title: "Dune", authors: ["Frank Herbert"] }, dune]],
    });
    expect(await look()).toMatchObject({
      key: "title:Dune / Frank Herbert",
      tried: [`isbn:${ISBN_A}`, "title:Dune / Frank Herbert"],
      warnings: [`isbn:${ISBN_A} found nothing; matched by title`],
    });
    expect(server.asked).toHaveLength(2);
  });

  it("does not try a raw file name as the title", async () => {
    const { server, look } = world({ book: { title: "modular-monoliths", identifiers: { isbn: ISBN_A } } });
    expect(await look()).toMatchObject({ outcome: "not_found", key: null, tried: [`isbn:${ISBN_A}`] });
    expect(server.asked).toHaveLength(1);
  });

  it("finds nothing, naming every key it tried", async () => {
    const { look } = world({ text: `ISBN ${ISBN_A}` });
    expect(await look()).toMatchObject({
      outcome: "not_found",
      key: null,
      tried: [`isbn:${ISBN_A}`, "title:Dune / Frank Herbert"],
      found: null,
      proposal: null,
      warnings: [],
    });
  });
});

describe("lookupMetadata, the proposal", () => {
  const noPublisher = {
    identifiers: { isbn: ISBN_A },
    published: "1965-08-01T00:00:00+00:00",
    series: { name: "Dune", index: 1 },
  };
  const complete = { ...noPublisher, publisher: "Chilton" };

  it("proposes nothing for a Book whose Fields are all good", async () => {
    const found = { ...dune, published: "2005-08-02", series: { name: "Dune Chronicles", index: 1 } };
    const { look } = world({ book: complete, finds: [[byIsbn(ISBN_A), found]] });
    expect(await look()).toMatchObject({
      outcome: "nothing_to_propose",
      key: `isbn:${ISBN_A}`,
      found: { title: "Dune" },
      proposal: null,
    });
  });

  it("leaves out a Field the Library's owner keeps from downloads", async () => {
    const { look } = world({
      book: noPublisher,
      finds: [[byIsbn(ISBN_A), dune]],
      ignoredFields: ["publisher"],
    });
    expect((await look()).outcome).toBe("nothing_to_propose");
  });

  it("keeps the proposal with the Write gate off, and says so", async () => {
    const { look } = world({ writeEnabled: false, text: `ISBN ${ISBN_A}`, finds: [[byIsbn(ISBN_A), dune]] });
    expect(await look()).toMatchObject({ outcome: "proposal", writesOff: true });
  });
});

describe("lookupMetadata, how long it tries", () => {
  const text = `ISBN ${ISBN_A}\n\nISBN ${ISBN_B}\n\nISBN ${ISBN_C}`;

  it("starts no lookup once 40 seconds of the call have passed, and names the keys left", async () => {
    const { server, look } = world({ text });
    server.seconds = 20;
    expect(await look()).toMatchObject({
      outcome: "not_found",
      tried: [`isbn:${ISBN_A}`, `isbn:${ISBN_B}`],
      warnings: [`out of time; not tried: isbn:${ISBN_C}, title:Dune / Frank Herbert`],
    });
  });

  it("starts one just before that", async () => {
    const { server, look } = world({ text });
    server.seconds = 19.9;
    expect((await look()).tried).toHaveLength(3);
  });

  it("does not name the title as left once an ISBN has found something", async () => {
    const { server, look } = world({ text, finds: [[byIsbn(ISBN_A), other]] });
    server.seconds = 50;
    expect((await look()).warnings).toEqual([
      expect.stringContaining("title mismatch"),
      `out of time; not tried: isbn:${ISBN_B}, isbn:${ISBN_C}`,
    ]);
  });

  it("starts no more lookups once the call is cancelled", async () => {
    const { server, run } = world({ text });
    const call = new AbortController();
    server.onLookup = () => call.abort();
    await run({ signal: call.signal });
    expect(server.asked).toHaveLength(1);
  });
});

describe("lookupMetadata, failures", () => {
  const timeout: ContentServerError = { code: "timeout", retryable: true, url: "http://localhost:8080", attempts: 1 };

  it("fails with what Calibre reported, in the Library it asked", async () => {
    const { server, run } = world({ book: { identifiers: { isbn: ISBN_A } } });
    server.failing = { [ISBN_A]: timeout };
    expect(await run()).toEqual({ ok: false, error: { ...timeout, libraryId: "My_Books" } });
  });

  it("keeps a result it already has when a later lookup fails, and says so", async () => {
    const { server, look } = world({ text: `ISBN ${ISBN_A}\n\nISBN ${ISBN_B}`, finds: [[byIsbn(ISBN_A), other]] });
    server.failing = { [ISBN_B]: timeout };
    const found = await look();
    expect(found).toMatchObject({ key: `isbn:${ISBN_A}`, tried: [`isbn:${ISBN_A}`, `isbn:${ISBN_B}`] });
    expect(found.warnings[1]).toMatch(new RegExp(`^the lookup by isbn:${ISBN_B} failed: .*did not answer in time`));
  });

  it("is calibre_too_old below 9.19, before it reads any text", async () => {
    const { server, run } = world({
      text: `ISBN ${ISBN_A}`,
      options: {
        info: { libraries: [myBooks], defaultLibraryId: myBooks.id, calibreVersion: aCalibreVersion("9.18.0") },
      },
    });
    expect(await run()).toMatchObject({ ok: false, error: { code: "calibre_too_old", needed: "9.19" } });
    expect(server.downloads).toEqual([]);
    expect(server.asked).toEqual([]);
  });

  it("refuses a Book the Library lacks and a Library the server does not serve", async () => {
    const { run } = world();
    expect(await run({ bookId: 99 })).toMatchObject({
      ok: false,
      error: { code: "book_not_found", id: "99", libraryId: "My_Books" },
    });
    expect(await run({ library: "Nope" })).toMatchObject({ ok: false, error: { code: "library_not_found" } });
  });

  it("stops with the conversion when the server shuts down", async () => {
    const extractor = new FakeTextExtractor(() => err({ code: "conversion_aborted", retryable: true, format: "epub" }));
    const { server, run } = world({ extractor });
    expect(await run()).toMatchObject({ ok: false, error: { code: "conversion_aborted" } });
    expect(server.asked).toEqual([]);
  });
});

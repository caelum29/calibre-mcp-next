// Use-case seam: every Passage of a search inside a Book says its Place (#973, ADR-0059): the section
// that holds the match and, in a PDF, the page it stands on.
import { describe, expect, it } from "vitest";
import { createVmRegexScanner } from "../../src/adapters/matching/vm-regex-scanner.js";
import { createLibraryResolver } from "../../src/app/library-resolver.js";
import type { BookTextSource } from "../../src/app/ports/book-text.js";
import { searchInBook, type SearchInBookRequest } from "../../src/app/search-in-book.js";
import { TEXT_RULES_VERSION } from "../../src/domain/book-text/text-identity.js";
import { aLibrary } from "../fakes/builders.js";
import { FakeBookTextSource } from "../fakes/fake-book-text-source.js";
import { FakeContentServer } from "../fakes/fake-content-server.js";
import { SOME_STAMP } from "../fakes/text-identity.js";

const myBooks = aLibrary({ id: "My_Books", name: "My Books" });

// Four pages as pdftotext writes them, each ending in \f; page 3 nests three levels.
const PDF = [
  "The lamp stands alone.\n\f",
  "Preface\nWhy the lamp.\n\f",
  "Part I\nChapter 1\nSection 1.1\nThe lamp is lit.\n\f",
  "Chapter 2\nThe lamp goes out.\n\f",
].join("");
const pdfOutline = [
  { title: "Preface", level: 1, page: 2 },
  { title: "Part I", level: 1, page: 3 },
  { title: "Chapter 1", level: 2, page: 3 },
  { title: "Section 1.1", level: 3, page: 3 },
  { title: "Chapter 2", level: 2, page: 4 },
];
const at = (text: string, words: string): number => text.indexOf(words);

// enough lines for the chapter detector to take the headings
const PROSE = "The keeper counted the ships that passed in the night.\n".repeat(20);
const CHAPTERS = `Chapter 1\n${PROSE}\nChapter 2\nThe lamp goes out.\n${PROSE}`;
const CHAPTER_2 = { label: ["Chapter 2 — The lamp goes out."], start: at(CHAPTERS, "Chapter 2"), end: CHAPTERS.length };

function setup() {
  const server = new FakeContentServer({ info: { libraries: [myBooks], defaultLibraryId: myBooks.id } });
  const texts = new FakeBookTextSource({
    "My_Books/1": { pdf: { text: PDF, outlineSources: { pdfOutline } } },
    "My_Books/2": { epub: CHAPTERS },
    "My_Books/3": { pdf: CHAPTERS },
  });
  const ports = { libraries: createLibraryResolver({ server }), texts, scanner: createVmRegexScanner() };
  const search = async (request: Partial<SearchInBookRequest>) => {
    const found = await searchInBook(ports, { id: 1, query: "lamp", mode: "literal", limit: 10, ...request });
    if (!found.ok) throw new Error(`expected a page, got ${JSON.stringify(found.error)}`);
    return found.value;
  };
  return { ports, search };
}

describe("searchInBook: the Place of each Passage", () => {
  it("gives each Passage of a PDF its page and the section that holds the match, with the last 3 titles", async () => {
    const { search } = setup();
    const { passages } = await search({});
    expect(passages).toMatchObject([
      { pageLabel: 1, section: null },
      { pageLabel: 2, section: { label: ["Preface"], start: at(PDF, "Preface"), end: at(PDF, "Part I") } },
      {
        pageLabel: 3,
        section: {
          label: ["Part I", "Chapter 1", "Section 1.1"],
          start: at(PDF, "Section 1.1"),
          end: at(PDF, "Chapter 2"),
        },
      },
      {
        pageLabel: 4,
        section: { label: ["Part I", "Chapter 2"], start: at(PDF, "Chapter 2"), end: PDF.length },
      },
    ]);
  });

  it("gives a match just after a page break and a section start its own page and section, not the excerpt's", async () => {
    const { search } = setup();
    const { passages } = await search({ query: "Chapter 2" });
    expect(passages).toMatchObject([
      {
        offset: at(PDF, "Chapter 2"),
        pageLabel: 4,
        section: { label: ["Part I", "Chapter 2"], start: at(PDF, "Chapter 2") },
      },
    ]);
    // the excerpt begins on the page before
    expect(passages[0]?.excerpt).toContain("The lamp is lit.");
  });

  it("gives a Passage of an EPUB its section and no page", async () => {
    const { search } = setup();
    const { passages } = await search({ id: 2 });
    expect(passages).toMatchObject([{ pageLabel: null, section: CHAPTER_2 }]);
  });

  it("gives a Passage of a PDF without page breaks its section and no page", async () => {
    const { search } = setup();
    const { passages } = await search({ id: 3 });
    expect(passages).toMatchObject([{ pageLabel: null, section: CHAPTER_2 }]);
  });

  it("gives the Passages of a later page their Place too", async () => {
    const { search } = setup();
    const first = await search({ limit: 2 });
    const second = await search({ limit: 2, cursor: first.nextCursor ?? "" });
    expect(second.passages).toMatchObject([
      { pageLabel: 3 },
      { pageLabel: 4, section: { label: ["Part I", "Chapter 2"] } },
    ]);
  });

  it("builds the Outline once for a page of 30 Passages", async () => {
    const { ports } = setup();
    let read = 0;
    const texts: BookTextSource = {
      bookText: () =>
        Promise.resolve({
          ok: true,
          value: {
            format: "epub",
            text: "lamp ".repeat(40),
            textFingerprint: "forty lamps",
            textRulesVersion: TEXT_RULES_VERSION,
            converter: "ebook-convert",
            madeFrom: SOME_STAMP,
            // the Outline is built from these sources, so each build reads them
            get outlineSources() {
              read += 1;
              return {};
            },
          },
        }),
    };
    const found = await searchInBook({ ...ports, texts }, { id: 1, query: "lamp", mode: "literal", limit: 30 });
    expect(found.ok && found.value.passages).toMatchObject(Array.from({ length: 30 }, () => ({ pageLabel: null })));
    expect(read).toBe(1);
  });

  it("goes on with a Cursor issued before a Passage had a Place", async () => {
    const { ports } = setup();
    const seven = Array.from({ length: 7 }, (_, i) => `event ${i}.`).join(" ");
    const texts = new FakeBookTextSource({ "My_Books/1": { epub: seven } });
    // as main issued it for the page of three Passages of "event"
    const cursor =
      "eyJsIjoiTXlfQm9va3MiLCJiIjoxLCJmIjoiZXB1YiIsIm0iOiJsaXRlcmFsIiwicSI6ImV2ZW50IiwibiI6NjIsImkiOjMsImMiOiJkNmM3NzhmIiwiayI6ImNhbGlicmVfc2VhcmNoX2luX2Jvb2sifQ";
    const found = await searchInBook({ ...ports, texts }, { id: 1, query: "event", limit: 3, cursor });
    expect(found.ok && found.value.passages.map((p) => p.offset)).toEqual([27, 36, 45]);
  });
});

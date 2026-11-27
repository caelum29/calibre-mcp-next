// Use-case seam (#22): the Outline of a Book over fakes. The text comes through the real
// BookTextSource use-case on FakeContentServer and FakeTextExtractor (the Format's bytes are its
// raw text); the PDF outline and EPUB table of contents come from FakeOutlineSources.
import { describe, expect, it } from "vitest";
import { getBookOutline } from "../../src/app/book-outline.js";
import { createBookTextSource } from "../../src/app/book-text.js";
import type { Book } from "../../src/domain/book/book.js";
import type { DetectOptions } from "../../src/domain/outline/chapters.js";
import { aBook, aLibrary } from "../fakes/builders.js";
import { FakeContentServer, formatFileKey } from "../fakes/fake-content-server.js";
import { FakeOutlineSources } from "../fakes/fake-outline-sources.js";
import { FakeTextExtractor } from "../fakes/fake-text-extractor.js";
import { InMemoryTextCache } from "../fakes/in-memory-text-cache.js";

const shelf = aLibrary({ id: "Shelf", name: "My Shelf" });
const prose = "The keeper counted the ships that passed in the night.\n".repeat(20);

function setup(book: Book, text: string, byFormat: Record<string, DetectOptions> = {}) {
  const files = Object.fromEntries(
    book.formats.map((f) => [formatFileKey(shelf.id, book.id, f), new TextEncoder().encode(text)]),
  );
  const server = new FakeContentServer({
    info: { libraries: [shelf], defaultLibraryId: shelf.id },
    books: { [shelf.id]: [book] },
    files,
  });
  const texts = createBookTextSource({ server, extractor: new FakeTextExtractor(), cache: new InMemoryTextCache() });
  const sources = new FakeOutlineSources(byFormat);
  return { sources, ports: { server, texts, sources } };
}

describe("getBookOutline", () => {
  it("builds the Outline of a PDF from its outline, page by page", async () => {
    const book = aBook({ formats: ["PDF"] });
    const text = `Cover\n${prose}\fChapter One\n${prose}\fChapter Two\n${prose}`;
    const outline = [
      { title: "Chapter One", page: 2, level: 1 },
      { title: "Chapter Two", page: 3, level: 1 },
    ];
    const { ports } = setup(book, text, { pdf: { outline } });
    const result = await getBookOutline(ports, { id: book.id });
    expect(result).toMatchObject({
      ok: true,
      value: { libraryId: shelf.id, bookId: book.id, format: "pdf", source: "pdf-outline", totalChars: text.length },
    });
    const sections = result.ok ? result.value.sections : [];
    expect(sections.map((s) => [s.title, s.charStart])).toEqual([
      ["Chapter One", text.indexOf("Chapter One")],
      ["Chapter Two", text.indexOf("Chapter Two")],
    ]);
  });

  it("builds the Outline of an EPUB from its table of contents, one entry per spine document", async () => {
    const book = aBook({ formats: ["EPUB"] });
    const text = `# Opening\n\n${prose}\n# Middle\n\n${prose}`;
    const epubToc = {
      entries: [
        { title: "Opening", level: 1, href: "OEBPS/ch1.xhtml" },
        { title: "Middle", level: 1, href: "OEBPS/ch2.xhtml" },
      ],
      anchors: [
        { href: "OEBPS/ch1.xhtml", start: 0 },
        { href: "OEBPS/ch2.xhtml", start: text.indexOf("# Middle") },
      ],
    };
    const { ports } = setup(book, text, { epub: { epubToc } });
    const result = await getBookOutline(ports, { id: book.id, library: "My Shelf" });
    const sections = result.ok ? result.value.sections.map((s) => s.title) : result.error.code;
    expect([result.ok && result.value.source, sections]).toEqual(["epub-toc", ["Opening", "Middle"]]);
  });

  it("uses the chapter detector for a Book whose Format has no outline source", async () => {
    const book = aBook({ formats: ["TXT"] });
    const text = `Chapter 1\n${prose}Chapter 2\n${prose}`;
    const { ports, sources } = setup(book, text);
    const result = await getBookOutline(ports, { id: book.id });
    expect([result.ok && result.value.source, result.ok && result.value.sections.length]).toEqual(["chapters", 2]);
    expect(sources.reads).toEqual([]);
  });

  it("passes on why there is no Book text", async () => {
    const book = aBook({ formats: ["ODS"] });
    const { ports } = setup(book, "");
    expect(await getBookOutline(ports, { id: book.id })).toEqual({
      ok: false,
      error: { code: "no_extractable_format", retryable: false, formats: ["ODS"] },
    });
  });

  it("names a Library the Content Server does not serve", async () => {
    const book = aBook({ formats: ["PDF"] });
    const { ports } = setup(book, prose);
    const result = await getBookOutline(ports, { id: book.id, library: "Nowhere" });
    expect(result.ok ? "outline" : result.error.code).toBe("library_not_found");
  });
});

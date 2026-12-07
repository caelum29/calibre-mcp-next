// Use-case seam (#22, #126): the Outline of a Book over FakeContentServer (libraryInfo only) and
// FakeBookTextSource, whose Book texts carry the Outline sources their file would. No file bytes:
// the outline use-case never downloads a Format (ADR-0023).
import { describe, expect, it } from "vitest";
import { createLibraryResolver } from "../../src/app/library-resolver.js";
import { getBookOutline } from "../../src/app/book-outline.js";
import { MAX_SECTION_LEVEL } from "../../src/domain/outline/section-depth.js";
import { aBook, aLibrary } from "../fakes/builders.js";
import { FakeBookTextSource, type FakeText } from "../fakes/fake-book-text-source.js";
import { FakeContentServer } from "../fakes/fake-content-server.js";

const shelf = aLibrary({ id: "Shelf", name: "My Shelf" });
const prose = "The keeper counted the ships that passed in the night.\n".repeat(20);

function setup(formats: Record<string, FakeText>) {
  const server = new FakeContentServer({
    info: { libraries: [shelf], defaultLibraryId: shelf.id },
    books: { [shelf.id]: [aBook({ id: 7, formats: Object.keys(formats).map((f) => f.toUpperCase()) })] },
  });
  const texts = new FakeBookTextSource({ "Shelf/7": formats });
  return { server, texts, ports: { libraries: createLibraryResolver({ server }), texts } };
}

describe("getBookOutline", () => {
  it("builds the Outline of a PDF from the outline its Book text carries, without downloading the file", async () => {
    const text = `Cover\n${prose}\fChapter One\n${prose}\fChapter Two\n${prose}`;
    const pdfOutline = [
      { title: "Chapter One", page: 2, level: 1 },
      { title: "Chapter Two", page: 3, level: 1 },
    ];
    const { ports, server } = setup({ pdf: { text, outlineSources: { pdfOutline } } });
    const result = await getBookOutline(ports, { id: 7, maxLevel: MAX_SECTION_LEVEL });
    expect(result).toMatchObject({
      ok: true,
      value: { libraryId: shelf.id, bookId: 7, format: "pdf", source: "pdf-outline", totalChars: text.length },
    });
    const sections = result.ok ? result.value.sections : [];
    expect(sections.map((s) => [s.title, s.charStart])).toEqual([
      ["Chapter One", text.indexOf("Chapter One")],
      ["Chapter Two", text.indexOf("Chapter Two")],
    ]);
    expect(server.downloads).toEqual([]);
  });

  it("builds the Outline of an EPUB from its table of contents, one entry per spine document", async () => {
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
    const { ports } = setup({ epub: { text, outlineSources: { epubToc } } });
    const result = await getBookOutline(ports, { id: 7, maxLevel: MAX_SECTION_LEVEL, library: "My Shelf" });
    const sections = result.ok ? result.value.sections.map((s) => s.title) : result.error.code;
    expect([result.ok && result.value.source, sections]).toEqual(["epub-toc", ["Opening", "Middle"]]);
  });

  it("uses the chapter detector for a Book text with no Outline sources", async () => {
    const { ports } = setup({ pdf: `Chapter 1\n${prose}Chapter 2\n${prose}` });
    const result = await getBookOutline(ports, { id: 7, maxLevel: MAX_SECTION_LEVEL });
    expect([result.ok && result.value.source, result.ok && result.value.sections.length]).toEqual(["chapters", 2]);
  });

  it("asks for the Book text of the chosen Library, Book and Format", async () => {
    const { ports, texts } = setup({ pdf: prose, epub: prose });
    await getBookOutline(ports, { id: 7, maxLevel: MAX_SECTION_LEVEL, library: "My Shelf", format: "epub" });
    expect(texts.requests).toEqual([{ libraryId: shelf.id, bookId: 7, format: "epub" }]);
  });

  it("passes on why there is no Book text", async () => {
    const { ports, texts } = setup({ pdf: prose });
    texts.failWith({ code: "no_extractable_format", retryable: false, formats: ["ODS"] });
    expect(await getBookOutline(ports, { id: 7, maxLevel: MAX_SECTION_LEVEL })).toEqual({
      ok: false,
      error: { code: "no_extractable_format", retryable: false, formats: ["ODS"], libraryId: shelf.id },
    });
  });

  it("names a Library the Content Server does not serve", async () => {
    const { ports } = setup({ pdf: prose });
    const result = await getBookOutline(ports, { id: 7, maxLevel: MAX_SECTION_LEVEL, library: "Nowhere" });
    expect(result.ok ? "outline" : result.error.code).toBe("library_not_found");
  });

  it("keeps the sections down to maxLevel, with totalSections counting every one (#426)", async () => {
    const text = `Cover\n${prose}\fChapter One\n${prose}\fChapter Two\n${prose}`;
    const pdfOutline = [
      { title: "Chapter One", page: 2, level: 1 },
      { title: "One, part A", page: 2, level: 2 },
      { title: "Chapter Two", page: 3, level: 1 },
    ];
    const { ports } = setup({ pdf: { text, outlineSources: { pdfOutline } } });
    const result = await getBookOutline(ports, { id: 7, maxLevel: 1 });
    const shown = result.ok ? [result.value.sections.map((s) => s.title), result.value.totalSections] : result.error;
    expect(shown).toEqual([["Chapter One", "Chapter Two"], 3]);
  });

  it("shows at most 150 sections, in document order, with totalSections counting every one (#426)", async () => {
    const pages = Array.from({ length: 160 }, (_, i) => `Chapter ${i + 1}\n${prose}`);
    const pdfOutline = pages.map((_, i) => ({ title: `Chapter ${i + 1}`, page: i + 1, level: 1 }));
    const { ports } = setup({ pdf: { text: pages.join("\f"), outlineSources: { pdfOutline } } });
    const result = await getBookOutline(ports, { id: 7, maxLevel: MAX_SECTION_LEVEL });
    const shown = result.ok
      ? [result.value.sections.length, result.value.sections.at(-1)?.title, result.value.totalSections]
      : result.error;
    expect(shown).toEqual([150, "Chapter 150", 160]);
  });

  it("passes the call's signal on to the Book text, so a cancelled call stops its conversion (#151)", async () => {
    const { ports, texts } = setup({ pdf: prose });
    const signal = new AbortController().signal;
    await getBookOutline(ports, { id: 7, maxLevel: MAX_SECTION_LEVEL, signal });
    expect(texts.requests[0]?.signal).toBe(signal);
  });
});

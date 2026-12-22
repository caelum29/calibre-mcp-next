// Use-case seam (#751): a section the chapter detector finds starts on its heading's page, not at the
// page break before it, so calibre_show_book at that start opens the page the Reader's sidebar lists.
// pdftotext ends every page with `\f`, so a heading at the top of a page shares its line with it.
import { describe, expect, it } from "vitest";
import { getBookOutline } from "../../src/app/book-outline.js";
import { createLibraryResolver } from "../../src/app/library-resolver.js";
import { readerData } from "../../src/app/reader-data.js";
import { showBook } from "../../src/app/show-book.js";
import { MAX_SECTION_LEVEL } from "../../src/domain/outline/section-depth.js";
import { aBook, aLibrary } from "../fakes/builders.js";
import { FakeBookTextSource } from "../fakes/fake-book-text-source.js";
import { FakeContentServer } from "../fakes/fake-content-server.js";
import { FakeSigner } from "../fakes/fake-signer.js";

const shelf = aLibrary({ id: "Shelf", name: "My Shelf" });
const prose = "The keeper counted the ships that passed in the night.\n".repeat(20);

/** Five pages: page 3 is blank, so two page breaks precede "Chapter 2"; "Chapter 3" is mid-page. */
const NUMBERED = [
  "A short word before.\n",
  `Chapter 1. Tides\n${prose}`,
  "",
  `Chapter 2. Lamps\n${prose}`,
  `${prose}Chapter 3. Ships\n${prose}`,
]
  .map((page) => `${page}\f`)
  .join("");

/** An ATX heading at the top of page 2 and a setext one at the top of page 3. */
const MARKDOWN = ["A short word before.\n", `# Tides\n${prose}`, `Lamps\n=====\n${prose}`]
  .map((page) => `${page}\f`)
  .join("");

/** The Outline of a PDF with this Book text and no bookmarks, with the ports the other tools need. */
async function outlineOf(text: string) {
  const server = new FakeContentServer({
    info: { libraries: [shelf], defaultLibraryId: shelf.id },
    books: { [shelf.id]: [aBook({ id: 7, formats: ["PDF"] })] },
    files: { "Shelf/7/PDF": new TextEncoder().encode("%PDF-1.7 the file") },
  });
  const ports = {
    server,
    libraries: createLibraryResolver({ server }),
    texts: new FakeBookTextSource({ "Shelf/7": { pdf: text } }),
    signer: new FakeSigner(),
  };
  const outline = await getBookOutline(ports, { id: 7, maxLevel: MAX_SECTION_LEVEL });
  if (!outline.ok) throw new Error(outline.error.code);
  return { ports, outline: outline.value };
}

/** The page calibre_show_book opens at each section's start, and the page the Reader's sidebar lists. */
async function pagesOf(text: string) {
  const { ports, outline } = await outlineOf(text);
  const shown = await Promise.all(
    outline.sections.map(({ charStart }) => showBook(ports, { bookId: 7, offset: charStart })),
  );
  const handle = shown[0]?.ok && shown[0].value.handle.ok ? shown[0].value.handle.value : "";
  const reader = await readerData(ports, { handle });
  return {
    opened: shown.map((s) => (s.ok ? s.value.page : null)),
    sidebar: reader.ok ? reader.value.sections.map((s) => s.page) : [],
  };
}

describe("a detected heading at the top of a PDF page", () => {
  it("starts each numbered chapter at its heading, past the page breaks before it", async () => {
    const { outline } = await outlineOf(NUMBERED);
    const [one, two, three] = ["Chapter 1", "Chapter 2", "Chapter 3"].map((h) => NUMBERED.indexOf(h));
    expect(outline.source).toBe("chapters");
    expect(outline.sections.map((s) => [s.charStart, s.charEnd])).toEqual([
      [one, two],
      [two, three],
      [three, NUMBERED.length],
    ]);
    expect(outline.frontMatterEnd).toBe(one);
  });

  it("opens each chapter's heading page at its start, the page the sidebar lists", async () => {
    expect(await pagesOf(NUMBERED)).toEqual({ opened: [2, 4, 5], sidebar: [2, 4, 5] });
  });

  it("does the same for Markdown and setext headings", async () => {
    const { outline } = await outlineOf(MARKDOWN);
    expect(outline.sections.map((s) => s.charStart)).toEqual([MARKDOWN.indexOf("# Tides"), MARKDOWN.indexOf("Lamps")]);
    expect(await pagesOf(MARKDOWN)).toEqual({ opened: [2, 3], sidebar: [2, 3] });
  });

  it("moves the Front matter end with a body heading that is not the first section", async () => {
    const text = ["# Preface\nA short word before.\n", `# Tides\n${prose}`, `# Lamps\n${prose}`]
      .map((page) => `${page}\f`)
      .join("");
    const { outline } = await outlineOf(text);
    const body = text.indexOf("# Tides");
    expect([outline.frontMatterEnd, outline.sections[0]?.charEnd]).toEqual([body, body]);
  });

  it("claims no Front matter for a blank first page before a long opening", async () => {
    const text = ["", prose.repeat(3), `Chapter 1. Tides\n${prose}`, `Chapter 2. Lamps\n${prose}`]
      .map((page) => `${page}\f`)
      .join("");
    const { outline } = await outlineOf(text);
    expect([outline.source, outline.frontMatterEnd]).toEqual(["chapters", 0]);
  });

  it("leaves the Front matter end of a PDF with bookmarks where its heading rules put it", async () => {
    const text = ["# Preface\nA short word before.\n", `# Tides\n${prose}`, `# Lamps\n${prose}`]
      .map((page) => `${page}\f`)
      .join("");
    const pdfOutline = [
      { title: "One", page: 1, level: 1 },
      { title: "Two", page: 3, level: 1 },
    ];
    const { ports } = await outlineOf(text);
    const texts = new FakeBookTextSource({ "Shelf/7": { pdf: { text, outlineSources: { pdfOutline } } } });
    const outline = await getBookOutline({ ...ports, texts }, { id: 7, maxLevel: MAX_SECTION_LEVEL });
    // the page break that ends page 1, as before #751
    expect(outline).toMatchObject({
      ok: true,
      value: { source: "pdf-outline", frontMatterEnd: text.indexOf("# Tides") - 1 },
    });
  });
});

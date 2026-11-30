// Tool seam (#22): calibre_get_book_outline through the in-memory MCP client. Section titles are
// Book text, so they come inside the Untrusted fence; each section carries its character offset,
// which calibre_read_book takes; everything in structuredContent is also in the text.
import { afterEach, describe, expect, it } from "vitest";
import { z } from "zod";
import { BOOK_TEXT_SOURCE } from "../../src/app/ports/book-text.js";
import { NONCE_SOURCE } from "../../src/app/ports/runtime.js";
import { untrustedFence } from "../../src/domain/book-text/untrusted-fence.js";
import { MAX_SECTION_LEVEL } from "../../src/domain/outline/section-depth.js";
import { parityGaps } from "../catalog/channel-parity.js";
import { aBook, aLibrary } from "../fakes/builders.js";
import { FakeBookTextSource } from "../fakes/fake-book-text-source.js";
import { FakeContentServer } from "../fakes/fake-content-server.js";
import { FakeNonceSource, fakeNonce } from "../fakes/fake-nonce-source.js";
import { connectStdio, type Connected } from "../helpers.js";

const open: Connected[] = [];
afterEach(async () => {
  await Promise.all(open.splice(0).map((c) => c.close()));
});

const myBooks = aLibrary({ id: "My_Books", name: "My Books" });
const prose = "The keeper counted the ships that passed in the night.\n".repeat(20);
// Three PDF pages; the outline has two chapters and a sub-section of the first.
const PDF_TEXT = `Cover page\n${prose}\fChapter One\n${prose}\fChapter Two\n${prose}`;
const OUTLINE = [
  { title: "Chapter One", page: 2, level: 1 },
  { title: "One, part A", page: 2, level: 2 },
  { title: "Chapter Two", page: 3, level: 1 },
];

async function connect(texts: FakeBookTextSource): Promise<Connected["client"]> {
  const server = new FakeContentServer({
    info: { libraries: [myBooks], defaultLibraryId: myBooks.id },
    books: { [myBooks.id]: [aBook({ id: 42, formats: ["PDF"] })] },
  });
  const connected = await connectStdio({ pin: "2026-07-28" }, [], {
    server,
    providerOverrides: [
      { token: BOOK_TEXT_SOURCE, value: texts },
      { token: NONCE_SOURCE, value: new FakeNonceSource() },
    ],
  });
  open.push(connected);
  return connected.client;
}

// the outline travels with the Book text, read when it was converted (ADR-0023)
const pdfBook = () =>
  new FakeBookTextSource({ "My_Books/42": { pdf: { text: PDF_TEXT, outlineSources: { pdfOutline: OUTLINE } } } });

function textOf(result: { content: unknown }): string {
  const content = z.array(z.object({ type: z.string(), text: z.string().optional() })).parse(result.content);
  return content.map((c) => c.text ?? "").join("\n");
}

const sectionsShape = z.object({
  source: z.string().nullable(),
  titles: z.string(),
  sections: z.array(z.object({ level: z.number(), char_start: z.number() })),
});

/** A Book of `n` one-page chapters, "Chapter 1" to "Chapter n", each in the PDF outline. */
const chaptersBook = (n: number) => {
  const pages = Array.from({ length: n }, (_, i) => `Chapter ${i + 1}\n${prose}`);
  const pdfOutline = pages.map((_, i) => ({ title: `Chapter ${i + 1}`, page: i + 1, level: 1 }));
  return new FakeBookTextSource({ "My_Books/42": { pdf: { text: pages.join("\f"), outlineSources: { pdfOutline } } } });
};

const count = (haystack: string, needle: string): number => haystack.split(needle).length - 1;

/** `text` inside this connection's first fence, as structuredContent carries Book text. */
const fenced = (text: string): string => untrustedFence(fakeNonce(1)).wrap(text);

/** The text between a result's fence delimiters, and the text outside them. */
interface FenceSplit {
  inside: string;
  outside: string;
}

/** Splits a result's text at this connection's first fence. */
function splitFence(text: string): FenceSplit {
  const [before = "", rest = ""] = text.split(`[untrusted ${fakeNonce(1)}]`);
  const [inside = "", after = ""] = rest.split(`[/untrusted ${fakeNonce(1)}]`);
  return { inside, outside: before + after };
}

describe("calibre_get_book_outline", () => {
  it("puts every section title inside the Untrusted fence, each line with its offset", async () => {
    const client = await connect(pdfBook());
    const result = await client.callTool({ name: "calibre_get_book_outline", arguments: { book_id: 42 } });
    const { inside, outside } = splitFence(textOf(result));
    const lines = inside.split("\n").filter((l) => l.trim() !== "");
    expect(lines).toEqual([
      `0. level 1, chars ${PDF_TEXT.indexOf("Chapter One")}–${PDF_TEXT.indexOf("Chapter Two")}: Chapter One`,
      `1. level 2, parent 0, chars ${PDF_TEXT.indexOf("Chapter One")}–${PDF_TEXT.indexOf("Chapter Two")}: One, part A`,
      `2. level 1, chars ${PDF_TEXT.indexOf("Chapter Two")}–${PDF_TEXT.length}: Chapter Two`,
    ]);
    expect(["Chapter One", "One, part A", "Chapter Two"].filter((t) => outside.includes(t))).toEqual([]);
  });

  it("gives the sections and their source in structuredContent too, titles in the text's fence, every fact also in the text", async () => {
    const client = await connect(pdfBook());
    const result = await client.callTool({ name: "calibre_get_book_outline", arguments: { book_id: 42 } });
    expect(sectionsShape.parse(result.structuredContent)).toEqual({
      source: "pdf-outline",
      titles: fenced("Chapter One\nOne, part A\nChapter Two"),
      sections: [
        { level: 1, char_start: PDF_TEXT.indexOf("Chapter One") },
        { level: 2, char_start: PDF_TEXT.indexOf("Chapter One") },
        { level: 1, char_start: PDF_TEXT.indexOf("Chapter Two") },
      ],
    });
    expect(parityGaps(result.structuredContent, textOf(result))).toEqual([]);
  });

  it("fences the titles once in structuredContent, line i the title of text line i, and no title in sections (#147)", async () => {
    const client = await connect(pdfBook());
    const result = await client.callTool({ name: "calibre_get_book_outline", arguments: { book_id: 42 } });
    const { titles, sections } = sectionsShape.parse(result.structuredContent);
    const titleLines = splitFence(titles).inside.split("\n").slice(1, -1);
    const textTitles = splitFence(textOf(result))
      .inside.split("\n")
      .slice(1, -1)
      .map((line) => line.replace(/^\d+\. [^:]*: /, ""));
    expect([titleLines, textTitles]).toEqual([
      ["Chapter One", "One, part A", "Chapter Two"],
      ["Chapter One", "One, part A", "Chapter Two"],
    ]);
    const raw = z.object({ sections: z.array(z.record(z.string(), z.unknown())) }).parse(result.structuredContent);
    expect([sections.length, raw.sections.filter((s) => Object.hasOwn(s, "title"))]).toEqual([3, []]);
  });

  it.each([
    ["3 sections", pdfBook],
    ["61 sections", () => chaptersBook(61)],
  ])("names the result's nonce exactly four times across both channels, for %s (#147)", async (_, book) => {
    const client = await connect(book());
    const result = await client.callTool({
      name: "calibre_get_book_outline",
      arguments: { book_id: 42, max_level: 1 },
    });
    const both = textOf(result) + JSON.stringify(result.structuredContent);
    expect([result.isError, count(both, fakeNonce(1))]).toEqual([undefined, 4]);
  });

  it("gives no titles and no fence for a Book without an Outline (#147)", async () => {
    const client = await connect(new FakeBookTextSource({ "My_Books/42": { pdf: "Plain text, no headings." } }));
    const result = await client.callTool({ name: "calibre_get_book_outline", arguments: { book_id: 42 } });
    expect(sectionsShape.parse(result.structuredContent)).toEqual({ source: null, titles: "", sections: [] });
  });

  it("keeps only the top levels with max_level", async () => {
    const client = await connect(pdfBook());
    const result = await client.callTool({
      name: "calibre_get_book_outline",
      arguments: { book_id: 42, max_level: 1 },
    });
    expect(sectionsShape.parse(result.structuredContent).titles).toBe(fenced("Chapter One\nChapter Two"));
  });

  it("names the deepest level in the hint for the sections max_level left out", async () => {
    const client = await connect(pdfBook());
    const result = await client.callTool({
      name: "calibre_get_book_outline",
      arguments: { book_id: 42, max_level: 1 },
    });
    expect(textOf(result)).toContain(`pass a higher max_level (up to ${MAX_SECTION_LEVEL}) for the rest`);
  });

  it("clamps a max_level deeper than the Outline holds instead of rejecting it", async () => {
    const client = await connect(pdfBook());
    const result = await client.callTool({
      name: "calibre_get_book_outline",
      arguments: { book_id: 42, max_level: 9 },
    });
    const { sections } = sectionsShape.parse(result.structuredContent);
    expect([result.isError, sections.length]).toEqual([undefined, 3]);
  });

  it("names the deepest level in the max_level description", async () => {
    const client = await connect(pdfBook());
    const { tools } = await client.listTools();
    const input = z
      .object({ properties: z.object({ max_level: z.object({ description: z.string() }) }) })
      .parse(tools.find((t) => t.name === "calibre_get_book_outline")?.inputSchema);
    expect(input.properties.max_level.description).toContain(`to ${MAX_SECTION_LEVEL};`);
  });

  it("says why an encrypted Book has no Outline", async () => {
    const texts = pdfBook();
    texts.failWith({ code: "file_encrypted", retryable: false, format: "pdf" });
    const client = await connect(texts);
    const result = await client.callTool({ name: "calibre_get_book_outline", arguments: { book_id: 42 } });
    expect([result.isError, textOf(result).startsWith("[file_encrypted]")]).toEqual([true, true]);
  });
});

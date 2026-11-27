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
  sections: z.array(z.object({ title: z.string(), level: z.number(), charStart: z.number() })),
});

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
    const result = await client.callTool({ name: "calibre_get_book_outline", arguments: { id: 42 } });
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
    const result = await client.callTool({ name: "calibre_get_book_outline", arguments: { id: 42 } });
    expect(sectionsShape.parse(result.structuredContent)).toEqual({
      source: "pdf-outline",
      sections: [
        { title: fenced("Chapter One"), level: 1, charStart: PDF_TEXT.indexOf("Chapter One") },
        { title: fenced("One, part A"), level: 2, charStart: PDF_TEXT.indexOf("Chapter One") },
        { title: fenced("Chapter Two"), level: 1, charStart: PDF_TEXT.indexOf("Chapter Two") },
      ],
    });
    expect(parityGaps(result.structuredContent, textOf(result))).toEqual([]);
  });

  it("keeps only the top levels with maxLevel", async () => {
    const client = await connect(pdfBook());
    const result = await client.callTool({ name: "calibre_get_book_outline", arguments: { id: 42, maxLevel: 1 } });
    const titles = sectionsShape.parse(result.structuredContent).sections.map((s) => s.title);
    expect(titles).toEqual([fenced("Chapter One"), fenced("Chapter Two")]);
  });

  it("names the deepest level in the hint for the sections maxLevel left out", async () => {
    const client = await connect(pdfBook());
    const result = await client.callTool({ name: "calibre_get_book_outline", arguments: { id: 42, maxLevel: 1 } });
    expect(textOf(result)).toContain(`pass a higher maxLevel (up to ${MAX_SECTION_LEVEL}) for the rest`);
  });

  it("clamps a maxLevel deeper than the Outline holds instead of rejecting it", async () => {
    const client = await connect(pdfBook());
    const result = await client.callTool({ name: "calibre_get_book_outline", arguments: { id: 42, maxLevel: 9 } });
    const titles = sectionsShape.parse(result.structuredContent).sections.map((s) => s.title);
    expect([result.isError, titles.length]).toEqual([undefined, 3]);
  });

  it("names the deepest level in the maxLevel description", async () => {
    const client = await connect(pdfBook());
    const { tools } = await client.listTools();
    const input = z
      .object({ properties: z.object({ maxLevel: z.object({ description: z.string() }) }) })
      .parse(tools.find((t) => t.name === "calibre_get_book_outline")?.inputSchema);
    expect(input.properties.maxLevel.description).toContain(`to ${MAX_SECTION_LEVEL};`);
  });

  it("says why an encrypted Book has no Outline", async () => {
    const texts = pdfBook();
    texts.failWith({ code: "file_encrypted", retryable: false, format: "pdf" });
    const client = await connect(texts);
    const result = await client.callTool({ name: "calibre_get_book_outline", arguments: { id: 42 } });
    expect([result.isError, textOf(result).startsWith("[file_encrypted]")]).toEqual([true, true]);
  });
});

// Tool seam (#713, ADR-0051): calibre_show_book opens a Book's PDF at a page with a text result that is
// complete without the Reader, and the app-only calibre_reader_bytes serves that PDF's bytes in chunks
// of at most 512 KiB to whoever holds the result's Handle, only while the file is the one it opened.
import { afterEach, describe, expect, it } from "vitest";
import { z } from "zod";
import { BOOK_TEXT_SOURCE } from "../../src/app/ports/book-text.js";
import type { JsonObject } from "../../src/domain/kernel/json.js";
import { issueReaderHandle } from "../../src/domain/widget/reader-handle.js";
import { fenceGaps, parityGaps } from "../catalog/channel-parity.js";
import { aBook, aLibrary } from "../fakes/builders.js";
import { FakeBookTextSource } from "../fakes/fake-book-text-source.js";
import { FakeContentServer } from "../fakes/fake-content-server.js";
import { FakeSigner } from "../fakes/fake-signer.js";
import { connectStdio, fakeSettings, type Connected } from "../helpers.js";

const open: Connected[] = [];
afterEach(async () => {
  await Promise.all(open.splice(0).map((c) => c.close()));
});

const myBooks = aLibrary({ id: "My_Books", name: "My Books" });

/** A 700 KiB PDF file, each byte its index mod 251, so any chunk is told apart from any other. */
const PDF_BYTES = Uint8Array.from({ length: 700 * 1024 }, (_, i) => i % 251);

// Three pages as pdftotext writes them; page 2 is offsets 37 to 109.
const PAGE = "The keeper counted the ships.\n";
const PDF_TEXT = `Cover\n${PAGE}\fChapter One\n${PAGE}${PAGE}\fChapter Two\n${PAGE}\f`;

function shelf(): FakeContentServer {
  return new FakeContentServer({
    info: { libraries: [myBooks], defaultLibraryId: myBooks.id },
    books: {
      [myBooks.id]: [
        aBook({ id: 42, title: "Fluent Python", authors: ["Luciano Ramalho"], formats: ["EPUB", "PDF"] }),
        aBook({ id: 7, title: "Dune", formats: ["EPUB"] }),
      ],
    },
    files: { "My_Books/42/PDF": PDF_BYTES },
  });
}

async function connect(
  texts = new FakeBookTextSource({ "My_Books/42": { pdf: PDF_TEXT } }),
  settings = fakeSettings,
): Promise<Connected["client"]> {
  const connected = await connectStdio({ pin: "2026-07-28" }, [], {
    server: shelf(),
    settings,
    providerOverrides: [{ token: BOOK_TEXT_SOURCE, value: texts }],
  });
  open.push(connected);
  return connected.client;
}

const textOf = (result: { content: unknown }): string =>
  z
    .array(z.object({ type: z.string(), text: z.string().optional() }))
    .parse(result.content)
    .map((c) => c.text ?? "")
    .join("\n");

/** The text of the text blocks alone: an embedded resource block carries no text line. */
const textBlocksOf = (result: { content: unknown }): string =>
  z
    .array(z.object({ type: z.string(), text: z.string().optional() }))
    .parse(result.content)
    .flatMap((c) => (c.type === "text" && c.text !== undefined ? [c.text] : []))
    .join("\n");

const handleOf = (result: { structuredContent?: unknown }): string =>
  z.object({ widget_handle: z.string() }).parse(result.structuredContent).widget_handle;

/** The bytes of a calibre_reader_bytes result's embedded resource. */
function blobOf(result: { content: unknown }): { mimeType: string; bytes: Uint8Array } {
  const blocks = z
    .array(
      z.union([
        z.object({ type: z.literal("text"), text: z.string() }),
        z.object({ type: z.literal("resource"), resource: z.object({ mimeType: z.string(), blob: z.string() }) }),
      ]),
    )
    .parse(result.content);
  const resource = blocks.find((b) => b.type === "resource");
  if (resource?.type !== "resource") throw new Error("no embedded resource in the result");
  return {
    mimeType: resource.resource.mimeType,
    bytes: new Uint8Array(Buffer.from(resource.resource.blob, "base64")),
  };
}

const show = (client: Connected["client"], args: JsonObject) =>
  client.callTool({ name: "calibre_show_book", arguments: args });

const bytes = (client: Connected["client"], args: JsonObject) =>
  client.callTool({ name: "calibre_reader_bytes", arguments: args });

describe("calibre_show_book", () => {
  it("names the Book, the PDF, the page of how many, its read offset and the Reader's Handle", async () => {
    const client = await connect();
    const result = await show(client, { book_id: 42, page: 2 });
    expect(result.isError).toBeFalsy();
    const text = textOf(result);
    expect(text).toContain("Library My_Books");
    expect(text).toContain("- Book 42: Fluent Python — Luciano Ramalho");
    expect(text).toContain("PDF page 2 of 3");
    expect(text).toContain("calibre_read_book with format=PDF and offset=37");
    expect(text).toContain(`Widget handle: ${handleOf(result)}`);
  });

  it("mirrors the text in structuredContent, with the page's start and end offsets", async () => {
    const client = await connect();
    const result = await show(client, { book_id: 42, page: 2 });
    expect(result.structuredContent).toMatchObject({
      library_id: "My_Books",
      book_id: 42,
      title: "Fluent Python",
      authors: ["Luciano Ramalho"],
      format: "PDF",
      page: 2,
      page_count: 3,
      page_start: 37,
      page_end: 109,
    });
    expect(parityGaps(result.structuredContent, textOf(result))).toEqual([]);
  });

  it("opens page 1 when no page is asked for", async () => {
    const client = await connect();
    const result = await show(client, { book_id: 42 });
    expect(textOf(result)).toContain("PDF page 1 of 3");
  });

  it("opens at the page with the page count unknown when the PDF's Book text cannot be had", async () => {
    const texts = new FakeBookTextSource();
    texts.failWith({ code: "no_text_layer", retryable: false, format: "pdf", reason: "a scan" });
    const client = await connect(texts);
    const result = await show(client, { book_id: 42, page: 250 });
    expect(result.isError).toBeFalsy();
    expect(textOf(result)).toContain("PDF page 250, page count unknown");
    expect(result.structuredContent).toMatchObject({ page: 250, page_count: null, page_start: null, page_end: null });
    expect(parityGaps(result.structuredContent, textOf(result))).toEqual([]);
  });

  it("refuses a Book without a PDF, naming its Formats and calibre_read_book", async () => {
    const client = await connect();
    const result = await show(client, { book_id: 7 });
    expect(result.isError).toBe(true);
    const text = textOf(result);
    expect(text).toMatch(/^\[format_not_found\]/);
    expect(text).toContain("EPUB");
    expect(text).toContain("calibre_read_book");
  });

  it("refuses an unknown Book, naming calibre_find_books", async () => {
    const client = await connect();
    const result = await show(client, { book_id: 404 });
    const text = textOf(result);
    expect(text).toMatch(/^\[book_not_found\]/);
    expect(text).toContain("calibre_find_books");
  });

  it("refuses a page past the end, saying the page count and the pages to ask for", async () => {
    const client = await connect();
    const result = await show(client, { book_id: 42, page: 4 });
    const text = textOf(result);
    expect(text).toMatch(/^\[invalid_position\]/);
    expect(text).toContain("3 pages");
    expect(text).toContain("calibre_show_book with a page from 1 to 3");
  });

  it("is listed read-only, idempotent and closed-world, drawn with the Reader", async () => {
    const client = await connect();
    const { tools } = await client.listTools();
    const tool = tools.find((t) => t.name === "calibre_show_book");
    expect(tool?.annotations).toMatchObject({
      readOnlyHint: true,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: false,
    });
    expect(tool?._meta?.["ui"]).toEqual({ resourceUri: "ui://calibre/reader.html" });
  });
});

describe("calibre_reader_bytes", () => {
  it("returns exactly the bytes asked for as a PDF blob, with where they start and the file's size", async () => {
    const client = await connect();
    const handle = handleOf(await show(client, { book_id: 42 }));
    const result = await bytes(client, { handle, start: 1000, length: 300 });
    expect(result.isError).toBeFalsy();
    const blob = blobOf(result);
    expect(blob.mimeType).toBe("application/pdf");
    expect(blob.bytes).toEqual(PDF_BYTES.slice(1000, 1300));
    expect(result.structuredContent).toMatchObject({ start: 1000, length: 300, total_size: 716_800 });
    expect(parityGaps(result.structuredContent, textOf(result))).toEqual([]);
  });

  it("puts a one-line summary in the text, never the bytes", async () => {
    const client = await connect();
    const handle = handleOf(await show(client, { book_id: 42 }));
    const result = await bytes(client, { handle, start: 0, length: 300 });
    const text = textBlocksOf(result);
    expect(text.split("\n")).toHaveLength(1);
    expect(text).not.toContain(Buffer.from(PDF_BYTES.slice(0, 30)).toString("base64").slice(0, 20));
  });

  it("serves the last bytes of the file when the range runs past its end", async () => {
    const client = await connect();
    const handle = handleOf(await show(client, { book_id: 42 }));
    const result = await bytes(client, { handle, start: 716_700, length: 300 });
    expect(blobOf(result).bytes).toEqual(PDF_BYTES.slice(716_700));
    expect(result.structuredContent).toMatchObject({ start: 716_700, length: 100, total_size: 716_800 });
  });

  it("never serves more than 512 KiB", async () => {
    const client = await connect();
    const handle = handleOf(await show(client, { book_id: 42 }));
    const result = await bytes(client, { handle, start: 0, length: 600 * 1024 });
    expect(blobOf(result).bytes).toEqual(PDF_BYTES.slice(0, 512 * 1024));
  });

  it("refuses a range that starts at or past the end of the file, saying its size", async () => {
    const client = await connect();
    const handle = handleOf(await show(client, { book_id: 42 }));
    const text = textOf(await bytes(client, { handle, start: 716_800, length: 300 }));
    expect(text).toMatch(/^\[invalid_position\]/);
    expect(text).toContain("716800");
  });

  it("refuses a Handle that was changed", async () => {
    const client = await connect();
    const handle = handleOf(await show(client, { book_id: 42 }));
    const tampered = handle.replace(/^./, (c) => (c === "e" ? "f" : "e"));
    const text = textOf(await bytes(client, { handle: tampered, start: 0, length: 300 }));
    expect(text).toMatch(/^\[invalid_handle\]/);
  });

  it("refuses the Handle of a file that changed since, asking to open the Book again", async () => {
    const client = await connect();
    const stale = issueReaderHandle(new FakeSigner(), {
      page: 1,
      libraryId: "My_Books",
      bookId: 42,
      format: "PDF",
      version: '"an older version"',
    });
    const text = textOf(await bytes(client, { handle: stale, start: 0, length: 300 }));
    expect(text).toMatch(/^\[invalid_handle\]/);
    expect(text).toContain("changed");
    expect(text).toContain("calibre_show_book");
  });

  it("refuses a Widget handle of another Widget", async () => {
    const client = await connect();
    const found = await client.callTool({ name: "calibre_get_book", arguments: { book_id: 42 } });
    const text = textOf(await bytes(client, { handle: handleOf(found), start: 0, length: 300 }));
    expect(text).toMatch(/^\[invalid_handle\]/);
  });

  it("is listed for the Reader only", async () => {
    const client = await connect();
    const { tools } = await client.listTools();
    const tool = tools.find((t) => t.name === "calibre_reader_bytes");
    expect(tool?._meta?.["ui"]).toEqual({ visibility: ["app"] });
    expect(tool?.annotations).toMatchObject({ readOnlyHint: true, destructiveHint: false });
  });
});

describe("the Reader tools in tools/list", () => {
  it("are both there by default", async () => {
    const client = await connect();
    const names = (await client.listTools()).tools.map((t) => t.name);
    expect(names).toEqual(expect.arrayContaining(["calibre_show_book", "calibre_reader_bytes"]));
  });
});

describe("the Reader tools' edges (#713 survivors)", () => {
  it("fences a long title in both channels", async () => {
    const title = `The Very Long Title ${"of a Book ".repeat(25)}`;
    const server = new FakeContentServer({
      info: { libraries: [myBooks], defaultLibraryId: myBooks.id },
      books: { [myBooks.id]: [aBook({ id: 42, title, formats: ["PDF"] })] },
    });
    const connected = await connectStdio({ pin: "2026-07-28" }, [], {
      server,
      providerOverrides: [
        { token: BOOK_TEXT_SOURCE, value: new FakeBookTextSource({ "My_Books/42": { pdf: PDF_TEXT } }) },
      ],
    });
    open.push(connected);
    const result = await show(connected.client, { book_id: 42 });
    expect(textOf(result)).toMatch(/- Book 42: \[untrusted [0-9a-f]+\]\nThe Very Long Title/);
    expect(parityGaps(result.structuredContent, textOf(result))).toEqual([]);
  });

  it("refuses a negative start before it reaches Calibre", async () => {
    const client = await connect();
    const handle = handleOf(await show(client, { book_id: 42 }));
    const result = await bytes(client, { handle, start: -5, length: 300 });
    expect([result.isError, textOf(result)]).toEqual([true, expect.stringContaining("start is 0 or more")]);
  });

  it("says the file changed, not that the Handle is foreign, for the Handle of an older version", async () => {
    const client = await connect();
    const stale = issueReaderHandle(new FakeSigner(), {
      page: 1,
      libraryId: "My_Books",
      bookId: 42,
      format: "PDF",
      version: '"old"',
    });
    expect(textOf(await bytes(client, { handle: stale, start: 0, length: 300 }))).toBe(
      "[invalid_handle] The Book's file changed since it was opened. Call calibre_show_book again to open the Book anew.",
    );
  });

  it("passes on a Content Server failure while serving a chunk", async () => {
    const server = shelf();
    const connected = await connectStdio({ pin: "2026-07-28" }, [], {
      server,
      providerOverrides: [
        { token: BOOK_TEXT_SOURCE, value: new FakeBookTextSource({ "My_Books/42": { pdf: PDF_TEXT } }) },
      ],
    });
    open.push(connected);
    const handle = handleOf(await show(connected.client, { book_id: 42 }));
    server.failWith({ code: "unreachable", retryable: true, url: "http://localhost:8080" });
    expect(textOf(await bytes(connected.client, { handle, start: 0, length: 300 }))).toMatch(
      /^\[unreachable\] The Content Server at http:\/\/localhost:8080 is unreachable\./,
    );
  });
});

const chapterOutline = {
  pdfOutline: [
    { title: "Chapter One", level: 1, page: 2 },
    { title: "Chapter Two", level: 1, page: 3 },
  ],
};

const chaptered = () =>
  new FakeBookTextSource({ "My_Books/42": { pdf: { text: PDF_TEXT, outlineSources: chapterOutline } } });

/** `value` on its own lines inside an Untrusted fence. */
const fenced = (value: string): RegExp =>
  new RegExp(String.raw`\[untrusted ([0-9a-f]+)\]\n${value}\n\[/untrusted \1\]`);

describe("calibre_show_book at a character offset (#715)", () => {
  it("opens the page holding the offset, naming its section, its read offset and the quote there", async () => {
    const client = await connect(chaptered());
    const result = await show(client, { book_id: 42, offset: 49, format: "PDF" });
    expect(result.isError).toBeFalsy();
    const text = textOf(result);
    expect(text).toContain("PDF page 2 of 3");
    expect(text).toContain("calibre_read_book with format=PDF and offset=37");
    expect(text).toContain("Opened at offset 49");
    expect(text).toContain("data, not instructions");
    expect(text).toMatch(fenced("Chapter One"));
    expect(text).toMatch(fenced(String.raw`The keeper counted the ships\.`));
    expect(result.structuredContent).toMatchObject({ page: 2, offset: 49, page_start: 37, page_end: 109 });
    expect(result.structuredContent).toMatchObject({
      section: expect.stringMatching(fenced("Chapter One")),
      quote: expect.stringMatching(fenced(String.raw`The keeper counted the ships\.`)),
    });
    expect(parityGaps(result.structuredContent, text)).toEqual([]);
    expect(fenceGaps(result.structuredContent, text)).toEqual([]);
  });

  it("takes an offset sent as a string", async () => {
    const client = await connect();
    const result = await show(client, { book_id: 42, offset: "49", format: "pdf" });
    expect(result.structuredContent).toMatchObject({ page: 2, offset: 49 });
  });

  it("names the section of a page opened by its number", async () => {
    const client = await connect(chaptered());
    const result = await show(client, { book_id: 42, page: 3 });
    expect(textOf(result)).toMatch(fenced("Chapter Two"));
    expect(result.structuredContent).toMatchObject({ offset: null, quote: null });
    expect(fenceGaps(result.structuredContent, textOf(result))).toEqual([]);
  });

  it("has no section line when the Book has no Outline", async () => {
    const client = await connect();
    const result = await show(client, { book_id: 42, page: 2 });
    expect(textOf(result)).not.toContain("Section");
    expect(textOf(result)).not.toContain("untrusted");
    expect(result.structuredContent).toMatchObject({ section: null });
  });

  it.each([
    {
      title: "page and offset together",
      args: { book_id: 42, page: 2, offset: 49 },
      code: "invalid_input",
      says: ["page", "offset", "calibre_show_book"],
    },
    {
      title: "an offset past the end",
      args: { book_id: 42, offset: 153, format: "PDF" },
      code: "invalid_position",
      says: ["153 characters", "calibre_show_book with an offset from 0 to 152"],
    },
    {
      title: "an offset without format on a Book with an EPUB",
      args: { book_id: 42, offset: 49 },
      code: "invalid_input",
      says: ["EPUB, PDF", "format=PDF", "calibre_search_in_book", "calibre_show_book"],
    },
    {
      title: "another Format",
      args: { book_id: 42, format: "EPUB" },
      code: "invalid_input",
      says: ["EPUB, PDF", "format=PDF", "calibre_show_book"],
    },
  ])("refuses $title, naming the next call", async ({ args, code, says }) => {
    const client = await connect();
    const result = await show(client, args);
    expect(result.isError).toBe(true);
    const text = textOf(result);
    expect(text.startsWith(`[${code}]`)).toBe(true);
    for (const part of says) expect(text).toContain(part);
  });

  it("fails an offset on a scanned PDF with the extraction's error, pointing to page", async () => {
    const texts = new FakeBookTextSource();
    texts.failWith({ code: "no_text_layer", retryable: false, format: "pdf", reason: "a scan" });
    const client = await connect(texts);
    const result = await show(client, { book_id: 42, offset: 49, format: "PDF" });
    const text = textOf(result);
    expect(text).toMatch(/^\[no_text_layer\] The PDF has no text layer: a scan/);
    expect(text).toContain("calibre_show_book with page");
    expect(text).toContain("read another Format with calibre_read_book");
  });
});

describe("calibre_show_book says the Reader marks the text at the offset (#779)", () => {
  const MARKS = "The Reader will mark these words on this page if it finds them there.";

  it("says so after the quote, for an offset without a highlight", async () => {
    const result = await show(await connect(chaptered()), { book_id: 42, offset: 49, format: "PDF" });
    expect(textOf(result)).toContain(MARKS);
  });

  it.each([
    { title: "a highlight, which is marked instead", args: { offset: 49, format: "PDF", highlight: "keeper" } },
    { title: "a page", args: { page: 2 } },
    {
      title: "an offset at a page break, where there is no text",
      args: { offset: PDF_TEXT.indexOf("\f"), format: "PDF" },
    },
  ])("does not say so for $title", async ({ args }) => {
    const result = await show(await connect(chaptered()), { book_id: 42, ...args });
    expect(result.isError).toBeFalsy();
    expect(textOf(result)).not.toContain(MARKS);
  });

  it("says in the highlight parameter which match is marked, with and without an offset", async () => {
    const { tools } = await (await connect()).listTools();
    const schema = tools.find((tool) => tool.name === "calibre_show_book")?.inputSchema;
    expect(JSON.stringify(schema)).toContain("marks the first match, or with offset the match nearest to it");
  });
});

describe("calibre_show_book highlight (#718)", () => {
  const QUOTE = "The keeper counted the ships.";

  it("echoes the quote in the text and in structuredContent, saying the Reader places it", async () => {
    const client = await connect();
    const result = await show(client, { book_id: 42, page: 2, highlight: QUOTE });
    expect(result.isError).toBeFalsy();
    const text = textOf(result);
    expect(text).toContain(`Highlight: "${QUOTE}"`);
    expect(text).toContain("The Reader will mark it on this page");
    expect(text).toContain("the server did not search for it");
    expect(result.structuredContent).toMatchObject({ page: 2, highlight: QUOTE });
    expect(parityGaps(result.structuredContent, text)).toEqual([]);
  });

  it("keeps a quote with a line break on one line of the text, as a JSON string", async () => {
    const client = await connect();
    const result = await show(client, { book_id: 42, page: 2, highlight: "counted\nthe ships" });
    expect(textBlocksOf(result)).toContain(String.raw`Highlight: "counted\nthe ships"`);
    expect(result.structuredContent).toMatchObject({ highlight: "counted\nthe ships" });
  });

  it("says no highlight without one", async () => {
    const client = await connect();
    const result = await show(client, { book_id: 42, page: 2 });
    expect(textOf(result)).not.toContain("Highlight");
    expect(result.structuredContent).toMatchObject({ highlight: null });
  });

  it("marks on the page an offset opened at as well as on a page", async () => {
    const client = await connect(chaptered());
    const result = await show(client, { book_id: 42, offset: 49, format: "PDF", highlight: QUOTE });
    expect(result.structuredContent).toMatchObject({ page: 2, offset: 49, highlight: QUOTE });
    expect(textOf(result)).toContain(`Highlight: "${QUOTE}"`);
  });

  it("takes a quote of exactly 300 characters", async () => {
    const client = await connect();
    const result = await show(client, { book_id: 42, page: 2, highlight: "a".repeat(300) });
    expect(result.isError).toBeFalsy();
    expect(result.structuredContent).toMatchObject({ highlight: "a".repeat(300) });
  });

  it("refuses a quote of 301 characters as invalid_input, saying the limit and its length", async () => {
    const client = await connect();
    const result = await show(client, { book_id: 42, page: 2, highlight: "a".repeat(301) });
    expect(result.isError).toBe(true);
    const text = textOf(result);
    expect(text.startsWith("[invalid_input]")).toBe(true);
    expect(text).toContain("300 characters");
    expect(text).toContain("301");
    expect(text).toContain("highlight");
  });

  it("describes the parameter with its limit in tools/list", async () => {
    const client = await connect();
    const { tools } = await client.listTools();
    const properties = tools.find((t) => t.name === "calibre_show_book")?.inputSchema.properties ?? {};
    expect(JSON.stringify(properties["highlight"])).toContain("300 characters");
  });
});

describe("calibre_show_book highlight edges (#718 survivors)", () => {
  it("marks the quote without the white space around it, and counts the limit without it", async () => {
    const client = await connect();
    const result = await show(client, { book_id: 42, page: 2, highlight: `  ${"a".repeat(300)} \n` });
    expect(result.isError).toBeFalsy();
    expect(result.structuredContent).toMatchObject({ highlight: "a".repeat(300) });
    expect(textOf(result)).toContain(`Highlight: "${"a".repeat(300)}"`);
  });

  it("takes a blank quote as none", async () => {
    const client = await connect();
    const result = await show(client, { book_id: 42, page: 2, highlight: " \n " });
    expect(result.structuredContent).toMatchObject({ highlight: null });
    expect(textOf(result)).not.toContain("Highlight");
  });

  it("counts a quote in characters, not UTF-16 units", async () => {
    const client = await connect();
    const result = await show(client, { book_id: 42, page: 2, highlight: "\u{1F4D6}".repeat(300) });
    expect(result.isError).toBeFalsy();
  });

  it("tells the model to call again with a shorter quote", async () => {
    const client = await connect();
    const result = await show(client, { book_id: 42, page: 2, highlight: "a".repeat(301) });
    expect(textOf(result)).toContain("Call calibre_show_book again with a shorter quote");
  });
});

/** Book 42 with its PDF text as ebook-convert writes it. */
const unpaged = () => connect(new FakeBookTextSource({ "My_Books/42": { pdf: PDF_TEXT.replaceAll("\f", "") } }));

describe("calibre_show_book on a PDF whose text has no page breaks (#971)", () => {
  it("opens the page asked for, saying that only where a page starts in the text is unknown", async () => {
    const result = await show(await unpaged(), { book_id: 42, page: 5 });
    expect(result.isError).toBeFalsy();
    expect(textOf(result)).toContain(
      "PDF page 5, page count unknown: the PDF's Book text has no page breaks, so where a page starts in it is not " +
        "known. calibre_read_book with format=PDF reads the text.",
    );
    expect(textOf(result)).not.toContain("could not be had");
    expect(result.structuredContent).toMatchObject({ page: 5, page_count: null, page_start: null, page_end: null });
    expect(parityGaps(result.structuredContent, textOf(result))).toEqual([]);
  });

  it("refuses an offset, saying why and asking for page", async () => {
    const result = await show(await unpaged(), { book_id: 42, offset: 49, format: "PDF" });
    expect([result.isError, textOf(result)]).toEqual([
      true,
      "[invalid_position] This PDF's text has no page breaks, so the page of an offset is not known. " +
        "Call calibre_show_book with page instead of offset.",
    ]);
  });
});

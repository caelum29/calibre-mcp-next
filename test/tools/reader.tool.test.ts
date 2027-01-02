// Tool seam (#716, ADR-0051): the app-only calibre_reader answers the Reader's Handle with what its
// header and sidebar draw: the title and authors, the cover served by this server, the Outline with the
// PDF page each section starts on, the page count and the file's size. Its text names no Book text.
import { afterEach, describe, expect, it } from "vitest";
import { z } from "zod";
import { BOOK_TEXT_SOURCE } from "../../src/app/ports/book-text.js";
import type { BookCover } from "../../src/domain/book/book.js";
import type { JsonObject } from "../../src/domain/kernel/json.js";
import { ok } from "../../src/domain/kernel/result.js";
import { issueReaderHandle } from "../../src/domain/widget/reader-handle.js";
import { fenceGaps, parityGaps } from "../catalog/channel-parity.js";
import { aBook, aLibrary } from "../fakes/builders.js";
import { FakeBookTextSource } from "../fakes/fake-book-text-source.js";
import { coverKey, FakeContentServer } from "../fakes/fake-content-server.js";
import { FakeSigner } from "../fakes/fake-signer.js";
import { connectStdio, fakeSettings, type Connected } from "../helpers.js";

const open: Connected[] = [];
afterEach(async () => {
  await Promise.all(open.splice(0).map((c) => c.close()));
});

const myBooks = aLibrary({ id: "My_Books", name: "My Books" });

/** A 3,000-byte PDF file. */
const PDF_BYTES = new Uint8Array(3000).fill(7);

const JPEG: BookCover = { bytes: new Uint8Array([0xff, 0xd8, 0xff, 0xd9]), mimeType: "image/jpeg" };

const prose = "The keeper counted the ships that passed in the night.\n".repeat(20);

// Five PDF pages as pdftotext writes them, and bookmarks with one section under a chapter.
const PDF_TEXT = `Cover\n${prose}\fChapter One\n${prose}\fSection Alpha\n${prose}\fSection Beta\n${prose}\fChapter Two\n${prose}\f`;
const OUTLINE = [
  { title: "Chapter One", page: 2, level: 1 },
  { title: "Section Alpha", page: 3, level: 2 },
  { title: "Section Beta", page: 4, level: 2 },
  { title: "Chapter Two", page: 5, level: 1 },
];
const withOutline = () =>
  new FakeBookTextSource({ "My_Books/42": { pdf: { text: PDF_TEXT, outlineSources: { pdfOutline: OUTLINE } } } });

function shelf(covers: Record<string, BookCover> = { [coverKey(myBooks.id, 42)]: JPEG }): FakeContentServer {
  return new FakeContentServer({
    info: { libraries: [myBooks], defaultLibraryId: myBooks.id },
    books: {
      [myBooks.id]: [aBook({ id: 42, title: "Fluent Python", authors: ["Luciano Ramalho"], formats: ["PDF"] })],
    },
    files: { "My_Books/42/PDF": PDF_BYTES },
    covers,
  });
}

async function connect(texts = withOutline(), server = shelf()): Promise<Connected["client"]> {
  const connected = await connectStdio({ pin: "2026-07-28" }, [], {
    server,
    settings: fakeSettings,
    providerOverrides: [{ token: BOOK_TEXT_SOURCE, value: texts }],
  });
  open.push(connected);
  return connected.client;
}

const blocksShape = z.array(
  z.union([
    z.object({ type: z.literal("text"), text: z.string() }),
    z.object({ type: z.literal("image"), data: z.string(), mimeType: z.string() }),
    z.object({ type: z.literal("resource"), resource: z.object({ mimeType: z.string(), text: z.string() }) }),
  ]),
);

/** The text of the text blocks alone: what the result says of itself. */
const textOf = (result: { content: unknown }): string =>
  blocksShape
    .parse(result.content)
    .flatMap((c) => (c.type === "text" ? [c.text] : []))
    .join("\n");

const dataShape = z.object({
  title: z.string(),
  authors: z.array(z.string()),
  page_count: z.number().nullable(),
  total_size: z.number(),
  sections: z.array(z.object({ title: z.string(), level: z.number(), page: z.number() })),
});

/** What the view draws from: the JSON resource, inside its Untrusted fence. */
function dataOf(result: { content: unknown }) {
  const block = blocksShape.parse(result.content).find((c) => c.type === "resource");
  if (block?.type !== "resource") throw new Error("no data resource in the result");
  expect(block.resource.mimeType).toBe("application/json");
  const [, , json = ""] = /^\[untrusted ([0-9a-f]+)\]\n(.*)\n\[\/untrusted \1\]$/.exec(block.resource.text) ?? [];
  return dataShape.parse(JSON.parse(json));
}

const coversOf = (result: { content: unknown }) => blocksShape.parse(result.content).filter((c) => c.type === "image");

const call = (client: Connected["client"], name: string, args: JsonObject) =>
  client.callTool({ name, arguments: args });

/** The Handle calibre_show_book gives for Book 42. */
async function handleFor(client: Connected["client"]): Promise<string> {
  const shown = await call(client, "calibre_show_book", { book_id: 42 });
  return z.object({ widget_handle: z.string() }).parse(shown.structuredContent).widget_handle;
}

const readerData = async (client: Connected["client"]) =>
  call(client, "calibre_reader", { handle: await handleFor(client) });

const placeShape = z.object({
  library_id: z.string(),
  book_id: z.number(),
  page: z.number(),
  offset: z.number().nullable(),
  section: z.string().nullable(),
  section_index: z.number().nullable(),
  quote: z.string().nullable(),
});

/** calibre_show_book with `args`, then calibre_reader with its Handle: the place the Reader is told. */
async function placeAfter(client: Connected["client"], args: JsonObject) {
  const shown = await call(client, "calibre_show_book", args);
  const { widget_handle: handle } = z.object({ widget_handle: z.string() }).parse(shown.structuredContent);
  const result = await call(client, "calibre_reader", { handle });
  const block = blocksShape.parse(result.content).find((c) => c.type === "resource");
  if (block?.type !== "resource") throw new Error("no data resource in the result");
  return placeShape.parse(JSON.parse(block.resource.text.split("\n")[1] ?? ""));
}

const SECTION_ALPHA = PDF_TEXT.indexOf("Section Alpha") + 30;

describe("calibre_reader answers the place calibre_show_book opened (#778)", () => {
  it("gives the PDF page of a call by page, with no offset, section or quote", async () => {
    expect(await placeAfter(await connect(), { book_id: 42, page: 3 })).toEqual({
      library_id: "My_Books",
      book_id: 42,
      page: 3,
      offset: null,
      section: null,
      section_index: null,
      quote: null,
    });
  });

  it("gives the offset of a call by offset, its PDF page and the section that holds it", async () => {
    expect(await placeAfter(await connect(), { book_id: 42, offset: SECTION_ALPHA })).toMatchObject({
      page: 3,
      offset: SECTION_ALPHA,
      section: "Section Alpha",
      section_index: 1,
    });
  });

  it("gives a top-level section that holds the offset, with no section above it", async () => {
    const offset = PDF_TEXT.indexOf("Chapter Two") + 30;
    expect(await placeAfter(await connect(), { book_id: 42, offset })).toMatchObject({
      section: "Chapter Two",
      section_index: 3,
    });
  });

  it.each([{ page: 3 }, { offset: SECTION_ALPHA }])(
    "gives the highlight as the quote to mark, at %o",
    async (place) => {
      const args = { book_id: 42, highlight: "  counted the ships ", ...place };
      expect(await placeAfter(await connect(), args)).toMatchObject({ page: 3, quote: "counted the ships" });
    },
  );

  it("gives the Book text at the offset as the quote to mark, without a highlight (#779)", async () => {
    const offset = PDF_TEXT.indexOf("The keeper", PDF_TEXT.indexOf("Section Alpha"));
    expect(await placeAfter(await connect(), { book_id: 42, offset })).toMatchObject({
      quote: "The keeper counted the ships that passed in the night.",
    });
  });

  it("keeps a scan's page, and converts the file once for the two calls", async () => {
    const texts = new FakeBookTextSource();
    texts.failWith({ code: "no_text_layer", retryable: false, format: "pdf", reason: "a scan" });
    const place = await placeAfter(await connect(texts), { book_id: 42, page: 4 });
    expect(place).toMatchObject({ page: 4, offset: null, section: null });
    expect(texts.requests).toHaveLength(1);
  });

  it("asks for the Book text again after a failure that is not a missing text layer", async () => {
    const texts = new FakeBookTextSource();
    texts.failWith({ code: "conversion_timeout", retryable: true, format: "pdf", seconds: 60 });
    await placeAfter(await connect(texts), { book_id: 42, page: 4 });
    expect(texts.requests).toHaveLength(2);
  });
});

describe("calibre_reader", () => {
  it("gives the title, the authors, the page count, the file's size and the Outline with each section's page", async () => {
    const result = await readerData(await connect());
    expect(result.isError).toBeFalsy();
    expect(dataOf(result)).toEqual({
      title: "Fluent Python",
      authors: ["Luciano Ramalho"],
      page_count: 5,
      total_size: 3000,
      sections: [
        { title: "Chapter One", level: 1, page: 2 },
        { title: "Section Alpha", level: 2, page: 3 },
        { title: "Section Beta", level: 2, page: 4 },
        { title: "Chapter Two", level: 1, page: 5 },
      ],
    });
  });

  it("puts a chapter heading found at the top of a page on that page, not on the one before", async () => {
    const chapters = `${prose}\fChapter 1\n${prose}\n\fChapter 2\n${prose}\f`;
    const texts = new FakeBookTextSource({ "My_Books/42": { pdf: chapters } });
    const { sections } = dataOf(await readerData(await connect(texts)));
    expect(sections.map((s) => s.page)).toEqual([2, 3]);
  });

  it("keeps a bookmark of a page without text, such as a plate, on that page", async () => {
    const pdfOutline = [
      { title: "Plate", page: 2, level: 1 },
      { title: "Chapter One", page: 3, level: 1 },
    ];
    const pdf = `${prose}\f\fChapter One\n${prose}\f`;
    const texts = new FakeBookTextSource({ "My_Books/42": { pdf: { text: pdf, outlineSources: { pdfOutline } } } });
    const { sections } = dataOf(await readerData(await connect(texts)));
    expect(sections.map((s) => s.page)).toEqual([2, 3]);
  });

  it("gives the cover as an image block, served by this server", async () => {
    const result = await readerData(await connect());
    expect(coversOf(result)).toEqual([
      { type: "image", data: Buffer.from(JPEG.bytes).toString("base64"), mimeType: "image/jpeg" },
    ]);
    expect(result.structuredContent).toMatchObject({ has_cover: true });
  });

  it("gives no image for a Book without a cover", async () => {
    const result = await readerData(await connect(withOutline(), shelf({})));
    expect(coversOf(result)).toEqual([]);
    expect(result.structuredContent).toMatchObject({ has_cover: false });
  });

  it("gives no sections for a Book without an Outline", async () => {
    const texts = new FakeBookTextSource({ "My_Books/42": { pdf: `${prose}\f${prose}\f` } });
    const result = await readerData(await connect(texts));
    expect(dataOf(result)).toMatchObject({ page_count: 2, sections: [] });
    expect(result.structuredContent).toMatchObject({ section_count: 0 });
  });

  it("still answers, the page count unknown and without sections, when the PDF's Book text cannot be had", async () => {
    const texts = new FakeBookTextSource();
    texts.failWith({ code: "no_text_layer", retryable: false, format: "pdf", reason: "a scan" });
    const result = await readerData(await connect(texts));
    expect(result.isError).toBeFalsy();
    expect(dataOf(result)).toMatchObject({ title: "Fluent Python", page_count: null, sections: [] });
  });

  it("sums itself up in the text, with no Book text and every fact of structuredContent", async () => {
    const result = await readerData(await connect());
    const text = textOf(result);
    expect(text).toContain("- Book 42: Fluent Python — Luciano Ramalho");
    expect(OUTLINE.filter(({ title }) => text.includes(title))).toEqual([]);
    expect(parityGaps(result.structuredContent, text)).toEqual([]);
    expect(fenceGaps(result.structuredContent, text)).toEqual([]);
    expect(result.structuredContent).toMatchObject({
      library_id: "My_Books",
      book_id: 42,
      format: "PDF",
      page_count: 5,
      total_size: 3000,
      section_count: 4,
    });
  });

  it("refuses a Handle that was changed", async () => {
    const client = await connect();
    const handle = await handleFor(client);
    const tampered = handle.replace(/^./, (c) => (c === "e" ? "f" : "e"));
    const result = await call(client, "calibre_reader", { handle: tampered });
    expect([result.isError, textOf(result)]).toEqual([true, expect.stringMatching(/^\[invalid_handle\]/)]);
  });

  it("refuses the Handle of a file that changed since, asking to open the Book again", async () => {
    const stale = issueReaderHandle(new FakeSigner(), {
      page: 1,
      libraryId: "My_Books",
      bookId: 42,
      format: "PDF",
      version: '"an older version"',
    });
    const result = await call(await connect(), "calibre_reader", { handle: stale });
    expect(textOf(result)).toBe(
      "[invalid_handle] The Book's file changed since it was opened. Call calibre_show_book again to open the Book anew.",
    );
  });

  it("says in its text that a Book has no cover, its pages are uncounted and it has no sections", async () => {
    const texts = new FakeBookTextSource();
    texts.failWith({ code: "no_text_layer", retryable: false, format: "pdf", reason: "a scan" });
    const result = await readerData(await connect(texts, shelf({})));
    expect(textOf(result).split("\n")).toEqual([
      "Reader data, Library My_Books:",
      "- Book 42: Fluent Python — Luciano Ramalho",
      "Format: PDF, page count unknown, 3000 bytes.",
      "Outline: 0 sections. Cover: no.",
    ]);
  });

  it("says in its text what a Book with a cover and an Outline has", async () => {
    const text = textOf(await readerData(await connect()));
    expect(text).toContain("Format: PDF, 5 pages, 3000 bytes.\nOutline: 4 sections. Cover: yes.");
  });

  it("fences a long title in both channels", async () => {
    const title = `The Very Long Title ${"of a Book ".repeat(25)}`;
    const server = new FakeContentServer({
      info: { libraries: [myBooks], defaultLibraryId: myBooks.id },
      books: { [myBooks.id]: [aBook({ id: 42, title, formats: ["PDF"] })] },
      files: { "My_Books/42/PDF": PDF_BYTES },
    });
    const result = await readerData(await connect(withOutline(), server));
    expect(textOf(result)).toMatch(/- Book 42: \[untrusted [0-9a-f]+\]\nThe Very Long Title/);
    expect(parityGaps(result.structuredContent, textOf(result))).toEqual([]);
  });

  it("names the data it embeds after the file, beside its own cover", async () => {
    const { content } = await readerData(await connect());
    expect(content).toContainEqual(
      expect.objectContaining({
        resource: expect.objectContaining({ uri: "calibre-mcp://reader/My_Books/42/PDF/data" }),
      }),
    );
  });

  it("names calibre_find_books for a Book gone since it was opened, and passes on a Content Server failure", async () => {
    const server = shelf();
    const client = await connect(withOutline(), server);
    const handle = await handleFor(client);
    server.book = () => Promise.resolve(ok(undefined));
    expect(textOf(await call(client, "calibre_reader", { handle }))).toMatch(
      /^\[book_not_found\].*calibre_find_books/s,
    );
    server.failWith({ code: "unreachable", retryable: true, url: "http://localhost:8080" });
    expect(textOf(await call(client, "calibre_reader", { handle }))).toMatch(/^\[unreachable\]/);
  });

  it("is listed for the Reader only, read-only", async () => {
    const { tools } = await (await connect()).listTools();
    const tool = tools.find((t) => t.name === "calibre_reader");
    expect(tool?._meta?.["ui"]).toEqual({ visibility: ["app"] });
    expect(tool?.annotations).toMatchObject({
      readOnlyHint: true,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: false,
    });
  });
});

describe("calibre_reader on a PDF whose text has no page breaks (#971)", () => {
  it("says the page count is unknown and lists no section, as for a scan", async () => {
    const unpaged = `Chapter 1\n${prose}\nChapter 2\n${prose}`;
    const texts = new FakeBookTextSource({ "My_Books/42": { pdf: unpaged } });
    const result = await readerData(await connect(texts));
    expect(textOf(result)).toContain("Format: PDF, page count unknown, 3000 bytes.\nOutline: 0 sections.");
    expect(dataOf(result)).toMatchObject({ page_count: null, sections: [] });
    expect(parityGaps(result.structuredContent, textOf(result))).toEqual([]);
  });
});

// Tool seam: calibre_check_metadata with checks: ["no_text"] through the MCP client (#459): a page in
// the text and in structuredContent, how far the run has come, and the Cursor that continues it.
import { afterEach, describe, expect, it } from "vitest";
import { z } from "zod";
import { TEXT_EXTRACTOR } from "../../src/app/ports/converters.js";
import { NO_TEXT_BATCH } from "../../src/domain/curation/check-run.js";
import type { JsonObject } from "../../src/domain/kernel/json.js";
import { toolParityGaps } from "../catalog/channel-parity.js";
import { aBook, aLibrary } from "../fakes/builders.js";
import { FakeContentServer, formatFileKey } from "../fakes/fake-content-server.js";
import { FakeTextExtractor } from "../fakes/fake-text-extractor.js";
import { connectStdio, type Connected } from "../helpers.js";

const open: Connected[] = [];
afterEach(async () => {
  await Promise.all(open.splice(0).map((c) => c.close()));
});

const myBooks = aLibrary({ id: "My_Books", name: "My Books" });
const COUNT = NO_TEXT_BATCH + 1;

/** The text in the file of each Book: Book 2 is a scan. */
const textOf = (id: number) => new TextEncoder().encode(id === 2 ? "" : "A page of text. ".repeat(20));

/** A Library of COUNT PDFs: Book 1 is a DJVU, Book 2 a scan, every other one has a page of text. */
async function connect() {
  const books = Array.from({ length: COUNT }, (_, i) =>
    aBook({ id: i + 1, title: `Shelf ${i + 1}`, formats: [i === 0 ? "DJVU" : "PDF"] }),
  );
  const server = new FakeContentServer({
    info: { libraries: [myBooks], defaultLibraryId: myBooks.id },
    books: { [myBooks.id]: books },
    files: Object.fromEntries(books.map(({ id }) => [formatFileKey(myBooks.id, id, "pdf"), textOf(id)])),
  });
  const extractor = new FakeTextExtractor();
  const connected = await connectStdio({ pin: "2026-07-28" }, [], {
    server,
    providerOverrides: [{ token: TEXT_EXTRACTOR, value: extractor }],
  });
  open.push(connected);
  const call = async (args: JsonObject) => {
    const result = await connected.client.callTool({ name: "calibre_check_metadata", arguments: args });
    const shown = result.content.map((c) => (c.type === "text" ? c.text : "")).join("\n");
    return { result, text: shown };
  };
  return { server, extractor, call };
}

const pageShape = z.object({
  issues: z.array(z.object({ book_id: z.number(), check: z.literal("no_text"), message: z.string() })),
  counts: z.record(z.string(), z.number()),
  no_text_progress: z.object({ books_checked: z.number(), books_total: z.number(), could_not_tell: z.number() }),
  next_cursor: z.string().nullable(),
});

describe("calibre_check_metadata with checks no_text (#459)", () => {
  it("gives a page of the Books without text and how far the run is, in both channels", async () => {
    const { extractor, call } = await connect();
    const { result, text } = await call({ checks: ["no_text"] });
    expect(result.isError).toBeFalsy();
    const page = pageShape.parse(result.structuredContent);
    expect(page.issues.map((issue) => issue.book_id)).toEqual([1, 2]);
    expect(page.counts).toEqual({ no_text: 2 });
    expect(page.no_text_progress).toEqual({ books_checked: NO_TEXT_BATCH, books_total: COUNT, could_not_tell: 0 });
    expect(text).toMatch(/^- Book 1: Shelf 1 — no_text \(warn\): .*DJVU/m);
    expect(text).toMatch(/^- Book 2: Shelf 2 — no_text \(warn\): .*PDF/m);
    expect(text).toContain(`${NO_TEXT_BATCH} of ${COUNT} Books`);
    expect(text.split("\n").at(-1)).toBe(`Next: cursor ${page.next_cursor}`);
    expect(toolParityGaps("calibre_check_metadata", result.structuredContent, text)).toEqual([]);
    // a cancelled call stops its conversion (#151)
    expect(extractor.signals[0]).toEqual(expect.any(AbortSignal));
  });

  it("continues with its Cursor to the last Book", async () => {
    const { call } = await connect();
    const first = pageShape.parse((await call({ checks: ["no_text"] })).result.structuredContent);
    const { result, text } = await call({ cursor: first.next_cursor ?? "" });
    const last = pageShape.parse(result.structuredContent);
    expect(last).toMatchObject({
      issues: [],
      counts: { no_text: 2 },
      no_text_progress: { books_checked: COUNT, books_total: COUNT, could_not_tell: 0 },
      next_cursor: null,
    });
    expect(toolParityGaps("calibre_check_metadata", result.structuredContent, text)).toEqual([]);
  });

  it("downloads nothing and names no progress in a run that does not ask for it", async () => {
    const { server, call } = await connect();
    const { result } = await call({});
    expect(result.structuredContent).not.toHaveProperty("no_text_progress");
    expect(server.downloads).toEqual([]);
  });
});

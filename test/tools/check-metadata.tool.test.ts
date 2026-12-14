// Tool seam: calibre_check_metadata through the MCP client (#456), over the recorded Test library:
// its wire names, annotations, Toolset `curation`, text and structuredContent parity, and the line
// that says writes are off. Test library Book 8 holds an `isbn` identifier; so do Books 12 and 14.
import { afterEach, describe, expect, it } from "vitest";
import { z } from "zod";
import { createContentServer } from "../../src/adapters/content-server/content-server.js";
import type { Settings } from "../../src/app/ports/runtime.js";
import { sentExpressionLine } from "../../src/domain/book/sent-expression.js";
import { toolParityGaps } from "../catalog/channel-parity.js";
import { aBook, aLibrary } from "../fakes/builders.js";
import { FakeContentServer } from "../fakes/fake-content-server.js";
import { ISBN_CHECKS } from "../fakes/field-shelf.js";
import { startReplayServer, type ReplayServer } from "../fakes/replay-server.js";
import { connectStdio, fakeSettings, type Connected } from "../helpers.js";

const open: Connected[] = [];
const replays: ReplayServer[] = [];
afterEach(async () => {
  await Promise.all(open.splice(0).map((c) => c.close()));
  await Promise.all(replays.splice(0).map((r) => r.close()));
});

/** A client of this server over a Content Server that replays the Test library's recordings. */
async function connectReplay(settings: Partial<Settings> = {}): Promise<Connected["client"]> {
  const replay = await startReplayServer();
  replays.push(replay);
  const server = createContentServer({ ...fakeSettings, serverUrl: replay.url, maxRetries: 2 });
  const connected = await connectStdio({ pin: "2026-07-28" }, [], {
    server,
    settings: { ...fakeSettings, ...settings },
  });
  open.push(connected);
  return connected.client;
}

/** The tool names a server with these settings lists. */
const listedNames = async (settings: Partial<Settings>): Promise<string[]> =>
  (await (await connectReplay(settings)).listTools()).tools.map((t) => t.name);

function textOf(result: { content: { type: string; text?: string }[] }): string {
  return result.content.map((c) => (c.type === "text" ? (c.text ?? "") : "")).join("\n");
}

const runShape = z.object({
  library_id: z.string(),
  books_read: z.number(),
  capped: z.boolean(),
  counts: z.record(z.string(), z.number()),
  issues: z.array(z.object({ book_id: z.number(), check: z.string(), severity: z.string() })),
  next_cursor: z.string().nullable(),
  writes_off_note: z.string().nullable(),
});

const NO_ISBN = [3, 4, 5, 7, 9, 10, 11, 13, 15, 17, 18, 19, 20, 21];
// Book 16 carries Book 8's ISBN in its ISBN-10 form (#488)
const ISBN_NOT_13 = [16];
// Calibre-side order of the run: by check, then by Book
const ISSUE_BOOKS = [...NO_ISBN, ...ISBN_NOT_13];

describe("calibre_check_metadata in tools/list", () => {
  it("is listed read-only and closed-world, with every hint explicit", async () => {
    const client = await connectReplay();
    const tool = (await client.listTools()).tools.find((t) => t.name === "calibre_check_metadata");
    expect(tool?.annotations).toMatchObject({
      readOnlyHint: true,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: false,
    });
    expect(Object.keys(tool?.inputSchema.properties ?? {}).toSorted()).toEqual([
      "book_ids",
      "checks",
      "cursor",
      "library_id",
      "limit",
      "query",
    ]);
  });

  it("is listed under Toolset curation, whatever the Write gate says, and hidden without it", async () => {
    expect(await listedNames({ writeEnabled: false })).toContain("calibre_check_metadata");
    expect(await listedNames({ writeEnabled: true })).toContain("calibre_check_metadata");
    expect(await listedNames({ toolsets: ["core", "reading"] })).not.toContain("calibre_check_metadata");
  });

  it("leaves calibre_status no longer marking curation as a Toolset with no tools", async () => {
    const connected = await connectStdio({ pin: "2026-07-28" }, [], { server: new FakeContentServer() });
    open.push(connected);
    const status = await connected.client.callTool({ name: "calibre_status", arguments: {} });
    expect(textOf(status)).toMatch(/Toolsets on: [^.]*\bcuration\b/);
    expect(textOf(status)).not.toContain("The curation Toolset has no tools yet.");
  });
});

describe("calibre_check_metadata over the recorded Test library", () => {
  it("lists the Books without an ISBN over the whole Library, with counts, in both channels", async () => {
    const client = await connectReplay();
    // #458: the Test library's Books fail the new checks too; this test is about the ISBN ones
    const checks = ISBN_CHECKS;
    const result = await client.callTool({ name: "calibre_check_metadata", arguments: { checks } });
    expect(result.isError).toBeFalsy();
    const text = textOf(result);
    const run = runShape.parse(result.structuredContent);
    expect(run).toMatchObject({
      library_id: "test-library",
      books_read: 18,
      capped: false,
      counts: { no_isbn: 14, isbn_invalid: 0, isbn_not_13: 1 },
      next_cursor: null,
    });
    expect(run.issues.map((issue) => issue.book_id)).toEqual(ISSUE_BOOKS);
    const noIsbn = run.issues.filter((issue) => issue.check === "no_isbn");
    expect(noIsbn.map((issue) => issue.book_id)).toEqual(NO_ISBN);
    expect(noIsbn.every((issue) => issue.severity === "warn")).toBe(true);
    expect(run.issues.filter((issue) => issue.check === "isbn_not_13").map((issue) => issue.book_id)).toEqual(
      ISBN_NOT_13,
    );
    expect([...text.matchAll(/^- Book (\d+): /gm)].map((m) => Number(m[1]))).toEqual(ISSUE_BOOKS);
    expect(text).toContain("no_isbn 14");
    expect(toolParityGaps("calibre_check_metadata", result.structuredContent, text)).toEqual([]);
  });

  it("checks only the book_ids given: Book 8 has its ISBN, Books 3 and 10 have none", async () => {
    const client = await connectReplay();
    const selection = { book_ids: [10, 8, 3], checks: ISBN_CHECKS };
    const result = await client.callTool({ name: "calibre_check_metadata", arguments: selection });
    const run = runShape.parse(result.structuredContent);
    expect(run.issues.map((issue) => issue.book_id)).toEqual([3, 10]);
    expect(run.books_read).toBe(3);
    expect(toolParityGaps("calibre_check_metadata", result.structuredContent, textOf(result))).toEqual([]);
  });

  it("keeps the fixes with the Write gate off, and says writes are off and how to turn them on", async () => {
    const off = await (
      await connectReplay({ writeEnabled: false })
    ).callTool({
      name: "calibre_check_metadata",
      arguments: { book_ids: [3] },
    });
    const note = runShape.parse(off.structuredContent).writes_off_note;
    expect(note).toContain("CALIBRE_MCP_ENABLE_WRITE");
    expect(textOf(off)).toContain(note ?? "");

    const on = await (
      await connectReplay({ writeEnabled: true })
    ).callTool({
      name: "calibre_check_metadata",
      arguments: { book_ids: [3] },
    });
    expect(runShape.parse(on.structuredContent).writes_off_note).toBeNull();
    expect(textOf(on)).not.toContain("CALIBRE_MCP_ENABLE_WRITE");
  });

  it("continues with its Cursor, and refuses the Cursor with other checks", async () => {
    const client = await connectReplay();
    const firstPage = { limit: 4, checks: ISBN_CHECKS };
    const first = await client.callTool({ name: "calibre_check_metadata", arguments: firstPage });
    const cursor = runShape.parse(first.structuredContent).next_cursor ?? "";
    expect(textOf(first).split("\n").at(-1)).toBe(`Next: cursor ${cursor}`);
    const second = await client.callTool({ name: "calibre_check_metadata", arguments: { limit: 4, cursor } });
    expect(runShape.parse(second.structuredContent).issues.map((issue) => issue.book_id)).toEqual([9, 10, 11, 13]);
    const refused = await client.callTool({
      name: "calibre_check_metadata",
      arguments: { limit: 4, cursor, checks: ["isbn_invalid"] },
    });
    expect(refused.isError).toBe(true);
    expect(textOf(refused)).toMatch(/^\[invalid_cursor\] /);
  });
});

// #509: a rewritten query is named in both channels, as calibre_find_books names it.
describe("calibre_check_metadata with a Python-style regex (#509)", () => {
  it("names the expression sent to Calibre in the text and in sent_query", async () => {
    const query = String.raw`tags:"~^scanned \(no text\)$"`;
    const sent = String.raw`tags:"~^scanned \\(no text\\)$"`;
    const scan = aBook({ title: "Scan" });
    const library = aLibrary({ id: "My_Books", name: "My Books" });
    const server = new FakeContentServer({
      info: { libraries: [library], defaultLibraryId: library.id },
      books: { [library.id]: [scan] },
      matches: { [library.id]: { [sent]: [scan.id] } },
    });
    const connected = await connectStdio({ pin: "2026-07-28" }, [], { server });
    open.push(connected);
    const result = await connected.client.callTool({ name: "calibre_check_metadata", arguments: { query } });
    expect(result.structuredContent).toMatchObject({ query, sent_query: sent, books_read: 1 });
    expect(textOf(result).split("\n")[1]).toBe(
      String.raw`Sent to Calibre as tags:"~^scanned \\(no text\\)$", so a regex keeps the backslash Calibre's parser takes from \( and \).`,
    );
    expect(toolParityGaps("calibre_check_metadata", result.structuredContent, textOf(result))).toEqual([]);
  });
});

describe("calibre_check_metadata: the Search hints of its query (#635)", () => {
  const QUERY = String.raw`genre:x or tags:"~^a \(b\)$"`;
  const SENT = String.raw`genre:x or tags:"~^a \\(b\\)$"`;

  async function connectShelf(): Promise<Connected["client"]> {
    const library = aLibrary({ id: "My_Books", name: "My Books" });
    const server = new FakeContentServer({
      info: { libraries: [library], defaultLibraryId: library.id },
      books: { [library.id]: [aBook({ id: 1 })] },
      matches: { [library.id]: { [SENT]: [1] } },
    });
    const connected = await connectStdio({ pin: "2026-07-28" }, [], { server });
    open.push(connected);
    return connected.client;
  }

  it("gives the hint lines of calibre_find_books, after the sent-expression line, in both channels", async () => {
    const client = await connectShelf();
    const found = await client.callTool({ name: "calibre_find_books", arguments: { query: QUERY } });
    const { hints } = z.object({ hints: z.array(z.string()).length(1) }).parse(found.structuredContent);
    const result = await client.callTool({ name: "calibre_check_metadata", arguments: { query: QUERY } });
    expect(result.structuredContent).toMatchObject({ sent_query: SENT, hints });
    expect(textOf(result).split("\n").slice(1, 3)).toEqual([sentExpressionLine(QUERY, SENT), ...hints]);
  });

  it("leaves hints out of structuredContent when there are none", async () => {
    const client = await connectShelf();
    const result = await client.callTool({ name: "calibre_check_metadata", arguments: { book_ids: [1] } });
    expect(result.isError).toBeFalsy();
    expect(result.structuredContent).not.toHaveProperty("hints");
  });
});

// Tool seam (#572, ADR-0047): calibre_add_books continuing a folder, through the in-memory MCP
// client, over the real LocalFiles adapter and a manual clock the fake converter moves on. The wire
// names next_cursor, totals and unconfirmed_files, a cursor round trip, the text carrying every fact
// of structuredContent, and cursor refused beside paths or when it is not one.
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { z } from "zod";
import { METADATA_READER, TEXT_EXTRACTOR } from "../../src/app/ports/converters.js";
import { CLOCK } from "../../src/app/ports/runtime.js";
import { ok } from "../../src/domain/kernel/result.js";
import { parityGaps } from "../catalog/channel-parity.js";
import { aLibrary } from "../fakes/builders.js";
import { FakeContentServer } from "../fakes/fake-content-server.js";
import { FakeMetadataReader } from "../fakes/fake-metadata-reader.js";
import { FakeTextExtractor } from "../fakes/fake-text-extractor.js";
import { ManualClock } from "../fakes/manual-clock.js";
import { connectStdio, fakeSettings, type Connected } from "../helpers.js";

const base = realpathSync(mkdtempSync(join(tmpdir(), "add-books-cursor-tool-")));
const folder = join(base, "Shelf");
const TITLES = { "a.epub": "Alpha", "b.epub": "Bravo", "c.epub": "Charlie" };
beforeAll(() => {
  mkdirSync(folder);
  for (const [name, title] of Object.entries(TITLES)) writeFileSync(join(folder, name), title);
});
afterAll(() => rmSync(base, { recursive: true, force: true }));

const open: Connected[] = [];
afterEach(async () => {
  await Promise.all(open.splice(0).map((c) => c.close()));
});

const testLibrary = aLibrary({ id: "test-library", name: "test-library" });

/** The arguments these calls give calibre_add_books. */
type AddArguments = {
  folder?: string;
  cursor?: string;
  paths?: string[];
  library_id?: string;
};

/** A client over an empty Library, where each file takes 30 s: two files per page. */
async function connect() {
  const clock = new ManualClock();
  const server = new FakeContentServer({
    info: { libraries: [testLibrary], defaultLibraryId: testLibrary.id },
    books: { [testLibrary.id]: [] },
    uploads: Object.fromEntries(
      Object.entries(TITLES).map(([name, title]) => [name, { title, authors: ["Ann Author"] }]),
    ),
  });
  const extractor = new FakeTextExtractor((file) => {
    void clock.sleep(30_000);
    return ok({ text: new TextDecoder().decode(file.bytes), converter: "ebook-convert" });
  });
  const metadata = new FakeMetadataReader(
    Object.fromEntries(Object.values(TITLES).map((title) => [title, { title, authors: ["Ann Author"] }])),
  );
  const connected = await connectStdio({ pin: "2026-07-28" }, [], {
    server,
    settings: { ...fakeSettings, writeEnabled: true, addRoots: [base] },
    providerOverrides: [
      { token: TEXT_EXTRACTOR, value: extractor },
      { token: METADATA_READER, value: metadata },
      { token: CLOCK, value: clock },
    ],
  });
  open.push(connected);
  const add = (args: AddArguments) => connected.client.callTool({ name: "calibre_add_books", arguments: args });
  return { server, add, client: connected.client };
}

function textOf(result: { content: { type: string; text?: string }[] }): string {
  return result.content.map((c) => (c.type === "text" ? (c.text ?? "") : "")).join("\n");
}

const withCursor = z.object({ next_cursor: z.string() });
const nextCursorOf = (result: { structuredContent?: unknown }): string =>
  withCursor.parse(result.structuredContent).next_cursor;

describe("calibre_add_books with cursor", () => {
  it("returns next_cursor while files are left, and the last page's totals from it", async () => {
    const { server, add } = await connect();
    server.failNext(
      "addBook",
      { code: "write_unconfirmed", retryable: false, url: "http://localhost:8080" },
      { afterApplying: true },
    );

    const first = await add({ folder, library_id: "test-library" });
    const second = await add({ cursor: nextCursorOf(first) });

    expect(first.structuredContent).toMatchObject({
      files: [{ path: "a.epub", outcome: "unconfirmed" }, { path: "b.epub" }],
      folder: { path: folder, files: 3 },
      next_cursor: expect.any(String),
    });
    expect(Object.keys(first.structuredContent ?? {})).not.toContain("totals");
    expect(second.structuredContent).toMatchObject({
      library_id: "test-library",
      files: [{ path: "c.epub", outcome: "added" }],
      folder: { path: folder, files: 3 },
      next_cursor: null,
      totals: { added: 2, duplicate: 0, refused: 0, unconfirmed: 1, no_text: 0 },
      unconfirmed_files: ["a.epub"],
    });
  });

  it("says every fact of structuredContent in the text of each page, and what to call next", async () => {
    const { server, add } = await connect();
    server.failNext(
      "addBook",
      { code: "write_unconfirmed", retryable: false, url: "http://localhost:8080" },
      { afterApplying: true },
    );

    const first = await add({ folder, library_id: "test-library" });
    const second = await add({ cursor: nextCursorOf(first) });

    expect([
      parityGaps(first.structuredContent ?? {}, textOf(first)),
      parityGaps(second.structuredContent ?? {}, textOf(second)),
    ]).toEqual([[], []]);
    expect(textOf(first)).toContain(`call calibre_add_books again with cursor: ${nextCursorOf(first)}`);
    expect(textOf(second)).toContain("Last page: the folder is done.");
    expect(textOf(second)).toMatch(/calibre_find_books[^\n]*\n- a\.epub/);
  });

  it("refuses cursor with paths as invalid_input, sending nothing", async () => {
    const { server, add } = await connect();
    const first = await add({ folder, library_id: "test-library" });
    const sent = server.uploads.length;

    const result = await add({ cursor: nextCursorOf(first), paths: [join(folder, "c.epub")] });

    expect([result.isError, textOf(result), server.uploads.length]).toEqual([
      true,
      "[invalid_input] A cursor continues a folder: pass it without paths.",
      sent,
    ]);
  });

  it("refuses a cursor it did not issue with invalid_cursor, naming the reason", async () => {
    const { server, add } = await connect();

    const result = await add({ cursor: "not-a-cursor", folder });

    expect([result.isError, textOf(result), server.uploads]).toEqual([
      true,
      expect.stringMatching(/^\[invalid_cursor\] This cursor was not issued by this server/),
      [],
    ]);
  });

  it("lists cursor in the input schema and next_cursor in the output schema", async () => {
    const { client } = await connect();

    const { tools } = await client.listTools();
    const tool = tools.find((t) => t.name === "calibre_add_books");

    expect([
      Object.keys(tool?.inputSchema.properties ?? {}),
      Object.keys(tool?.outputSchema?.["properties"] ?? {}),
    ]).toEqual([
      ["paths", "folder", "cursor", "tags_from_folders", "library_id", "allow_duplicate", "confirmation"],
      [
        "library_id",
        "files",
        "folder",
        "next_cursor",
        "totals",
        "unconfirmed_files",
        "check_query",
        "preview",
        "confirmation",
        "expires_at",
        "declined",
      ],
    ]);
  });
});

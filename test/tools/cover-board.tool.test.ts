// Tool seam (#24, ADR-0012): calibre_find_books carries a Widget handle and the Cover board's
// resource; the app-only calibre_cover_board resolves the handle, also in a second server instance on
// the same Data directory with nothing searched again; widget tools stay out of the model's catalog
// and the server advertises the MCP Apps extension (ADR-0038).
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { z } from "zod";
import { createHmacSigner } from "../../src/adapters/runtime/hmac-signer.js";
import { SIGNER } from "../../src/app/ports/runtime.js";
import { modelFacingTools } from "../catalog/catalog-lint.js";
import { parityGaps, toolParityGaps } from "../catalog/channel-parity.js";
import { aBook, aLibrary } from "../fakes/builders.js";
import { coverKey, FakeContentServer } from "../fakes/fake-content-server.js";
import { connectStdio, type Connected, type Mode } from "../helpers.js";

const open: Connected[] = [];
const dirs: string[] = [];
afterEach(async () => {
  await Promise.all(open.splice(0).map((c) => c.close()));
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

const myBooks = aLibrary({ id: "My_Books", name: "My Books" });
const JPEG = new Uint8Array([0xff, 0xd8, 0xff, 0xe0]);

/** One process's view of the Library: the same Books, the search only where the test runs it. */
function shelf(): FakeContentServer {
  return new FakeContentServer({
    info: { libraries: [myBooks], defaultLibraryId: myBooks.id },
    books: {
      [myBooks.id]: [
        aBook({ id: 3, title: "Emma", authors: ["Jane Austen"] }),
        aBook({ id: 7, title: "Dune", authors: ["Frank Herbert"] }),
        aBook({ id: 9, title: "Ubik", authors: ["Philip K. Dick"] }),
      ],
    },
    matches: { [myBooks.id]: { "tags:fiction": [7, 3, 9] } },
    covers: { [coverKey(myBooks.id, 7)]: { mimeType: "image/jpeg", bytes: JPEG } },
  });
}

/** A server instance whose Signer keeps its key in `dataDir`, as every process on that Data directory does. */
async function instance(server: FakeContentServer, dataDir: string, mode: Mode = { pin: "2026-07-28" }) {
  const signer = createHmacSigner({ env: {}, dataDir: { root: () => dataDir } });
  const connected = await connectStdio(mode, [], { server, providerOverrides: [{ token: SIGNER, value: signer }] });
  open.push(connected);
  return connected.client;
}

function dataDir(): string {
  const dir = mkdtempSync(join(tmpdir(), "cover-board-"));
  dirs.push(dir);
  return dir;
}

const textOf = (result: { content: unknown }): string =>
  z
    .array(z.object({ type: z.string(), text: z.string().optional() }))
    .parse(result.content)
    .map((c) => c.text ?? "")
    .join("\n");

const handleOf = (result: { structuredContent?: unknown }): string =>
  z.object({ widget_handle: z.string() }).parse(result.structuredContent).widget_handle;

describe("calibre_find_books with the Cover board", () => {
  it("carries a Widget handle in structuredContent and in the text", async () => {
    const client = await instance(shelf(), dataDir());
    const result = await client.callTool({ name: "calibre_find_books", arguments: { query: "tags:fiction" } });
    const handle = handleOf(result);
    expect(textOf(result)).toContain(`Widget handle: ${handle}`);
    expect(toolParityGaps("calibre_find_books", result.structuredContent, textOf(result))).toEqual([]);
  });

  it("carries no handle when no Book matches, or for the count alone", async () => {
    const client = await instance(shelf(), dataDir());
    const none = await client.callTool({ name: "calibre_find_books", arguments: { query: "tags:nothing" } });
    const count = await client.callTool({ name: "calibre_find_books", arguments: { query: "tags:fiction", limit: 0 } });
    const handles = [none, count].map(
      (r) => z.object({ widget_handle: z.null() }).safeParse(r.structuredContent).success,
    );
    expect(handles).toEqual([true, true]);
    expect(textOf(none)).not.toContain("Widget handle");
  });

  it("names the Cover board's ui:// resource in its tools/list entry", async () => {
    const client = await instance(shelf(), dataDir());
    const { tools } = await client.listTools();
    const findBooks = tools.find((t) => t.name === "calibre_find_books");
    expect(findBooks?._meta?.["ui"]).toEqual({ resourceUri: "ui://calibre/cover-board.html" });
  });

  it("gives calibre_search_full_text no Cover board", async () => {
    const client = await instance(shelf(), dataDir());
    const { tools } = await client.listTools();
    expect(tools.find((t) => t.name === "calibre_search_full_text")?._meta?.["ui"]).toBeUndefined();
  });
});

describe("calibre_cover_board", () => {
  it("resolves instance A's handle in instance B on one Data directory: Books 7, 3, 9, no search in B", async () => {
    const dir = dataDir();
    const serverB = shelf();
    const a = await instance(shelf(), dir);
    const b = await instance(serverB, dir);
    const found = await a.callTool({ name: "calibre_find_books", arguments: { query: "tags:fiction" } });
    const board = await b.callTool({ name: "calibre_cover_board", arguments: { handle: handleOf(found) } });
    expect(board.isError).toBeFalsy();
    expect(board.structuredContent).toMatchObject({
      library_id: "My_Books",
      label: "tags:fiction",
      books: [
        { book_id: 7, title: "Dune", has_cover: true },
        { book_id: 3, title: "Emma", has_cover: false },
        { book_id: 9, title: "Ubik", has_cover: false },
      ],
    });
    expect(serverB.searches).toEqual([]);
  });

  it("returns each cover through this server as an image block, in board order", async () => {
    const client = await instance(shelf(), dataDir());
    const found = await client.callTool({ name: "calibre_find_books", arguments: { query: "tags:fiction" } });
    const board = await client.callTool({ name: "calibre_cover_board", arguments: { handle: handleOf(found) } });
    expect(board.content).toContainEqual({
      type: "image",
      mimeType: "image/jpeg",
      data: Buffer.from(JPEG).toString("base64"),
    });
    expect(parityGaps(board.structuredContent, textOf(board))).toEqual([]);
  });

  it("carries no label for a search without a query, and names none in its text (#527)", async () => {
    const client = await instance(shelf(), dataDir());
    const found = await client.callTool({ name: "calibre_find_books", arguments: { sort: "newest" } });
    const board = await client.callTool({ name: "calibre_cover_board", arguments: { handle: handleOf(found) } });
    expect(board.structuredContent).toMatchObject({ label: null });
    expect(textOf(board)).toContain("Cover board in Library My_Books: 3 Books.");
  });

  it("answers a garbage handle with invalid_handle, showing no Books", async () => {
    const client = await instance(shelf(), dataDir());
    const board = await client.callTool({ name: "calibre_cover_board", arguments: { handle: "garbage" } });
    expect(board.isError).toBe(true);
    expect(textOf(board)).toMatch(/^\[invalid_handle\] /);
  });

  it("tells the model to get a fresh handle, and names a Library that is gone (#24 survivors)", async () => {
    const dir = dataDir();
    const a = await instance(shelf(), dir);
    const found = await a.callTool({ name: "calibre_find_books", arguments: { query: "tags:fiction" } });
    const elsewhere = new FakeContentServer({
      info: { libraries: [aLibrary({ id: "Other" })], defaultLibraryId: "Other" },
    });
    const b = await instance(elsewhere, dir);
    const gone = await b.callTool({ name: "calibre_cover_board", arguments: { handle: handleOf(found) } });
    const garbage = await b.callTool({ name: "calibre_cover_board", arguments: { handle: "garbage" } });
    expect(textOf(gone)).toMatch(/^\[library_not_found\] .*My_Books/);
    expect(textOf(garbage)).toContain("Call calibre_find_books or calibre_get_book again");
  });
});

describe.each([
  { mode: { pin: "2026-07-28" } as Mode, era: "modern" },
  { mode: "legacy" as Mode, era: "legacy" },
])("MCP Apps on the $era era", ({ mode }) => {
  it("advertises the io.modelcontextprotocol/ui extension", async () => {
    const connected = await connectStdio(mode);
    open.push(connected);
    expect(connected.client.getServerCapabilities()?.extensions).toEqual({
      "io.modelcontextprotocol/ui": { mimeTypes: ["text/html;profile=mcp-app"] },
    });
  });

  it("lists the widget tools as app-only and keeps them out of the model-facing catalog", async () => {
    const client = await instance(shelf(), dataDir(), mode);
    const { tools } = await client.listTools();
    const appOnly = tools.filter((t) => t.name === "calibre_cover_board" || t.name === "calibre_book_card");
    expect(appOnly.map((t) => t._meta?.["ui"])).toEqual([{ visibility: ["app"] }, { visibility: ["app"] }]);
    const modelFacing = modelFacingTools(tools).map((t) => t.name);
    expect(modelFacing).not.toContain("calibre_cover_board");
    expect(modelFacing).not.toContain("calibre_book_card");
    expect(modelFacing).toContain("calibre_find_books");
  });

  it("serves the Cover board and Book card as MCP Apps HTML resources", async () => {
    const client = await instance(shelf(), dataDir(), mode);
    for (const uri of ["ui://calibre/cover-board.html", "ui://calibre/book-card.html"]) {
      const { contents } = await client.readResource({ uri });
      expect(contents).toEqual([
        expect.objectContaining({ uri, mimeType: "text/html;profile=mcp-app", text: expect.stringContaining("<html") }),
      ]);
    }
  });
});

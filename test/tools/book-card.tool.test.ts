// Tool seam (#24, ADR-0012): calibre_get_book carries a Widget handle for its one Book and the Book
// card's resource, with its text still complete; the app-only calibre_book_card resolves the handle,
// and over a remote Library behind a login the cover comes through this server (example 3).
import { afterEach, describe, expect, it } from "vitest";
import { z } from "zod";
import { createContentServer } from "../../src/adapters/content-server/content-server.js";
import { parityGaps } from "../catalog/channel-parity.js";
import { aBook, aLibrary } from "../fakes/builders.js";
import { FakeContentServer } from "../fakes/fake-content-server.js";
import { startReplayServer, type ReplayServer } from "../fakes/replay-server.js";
import { connectStdio, fakeSettings, type Connected, type PortOverrides } from "../helpers.js";

const open: Connected[] = [];
const replays: ReplayServer[] = [];
afterEach(async () => {
  await Promise.all(open.splice(0).map((c) => c.close()));
  await Promise.all(replays.splice(0).map((r) => r.close()));
});

async function connect(ports: PortOverrides): Promise<Connected["client"]> {
  const connected = await connectStdio({ pin: "2026-07-28" }, [], ports);
  open.push(connected);
  return connected.client;
}

const textOf = (result: { content: unknown }): string =>
  z
    .array(z.object({ type: z.string(), text: z.string().optional() }))
    .parse(result.content)
    .map((c) => c.text ?? "")
    .join("\n");

const handleOf = (result: { structuredContent?: unknown }): string =>
  z.object({ widget_handle: z.string() }).parse(result.structuredContent).widget_handle;

const myBooks = aLibrary({ id: "My_Books", name: "My Books" });

function shelf(): FakeContentServer {
  return new FakeContentServer({
    info: { libraries: [myBooks], defaultLibraryId: myBooks.id },
    books: { [myBooks.id]: [aBook({ id: 42, title: "Fluent Python", formats: ["EPUB", "PDF"] })] },
  });
}

describe("calibre_get_book with the Book card", () => {
  it("carries a handle for Book 42 and the card's resource, and the text is still complete", async () => {
    const client = await connect({ server: shelf() });
    const result = await client.callTool({ name: "calibre_get_book", arguments: { book_id: 42 } });
    const text = textOf(result);
    expect(text).toContain("Book 42 in Library My_Books: Fluent Python");
    expect(text).toContain("Formats: EPUB, PDF");
    expect(text).toContain(`Widget handle: ${handleOf(result)}`);
    expect(parityGaps(result.structuredContent, text)).toEqual([]);
    const card = await client.callTool({ name: "calibre_book_card", arguments: { handle: handleOf(result) } });
    expect(card.structuredContent).toMatchObject({ library_id: "My_Books", book: { book_id: 42 } });
    const { tools } = await client.listTools();
    expect(tools.find((t) => t.name === "calibre_get_book")?._meta?.["ui"]).toEqual({
      resourceUri: "ui://calibre/book-card.html",
    });
  });
});

describe("calibre_book_card", () => {
  it("gives the details, a download link per Format, and the text says them too", async () => {
    const client = await connect({ server: shelf() });
    const found = await client.callTool({ name: "calibre_get_book", arguments: { book_id: 42 } });
    const card = await client.callTool({ name: "calibre_book_card", arguments: { handle: handleOf(found) } });
    expect(card.isError).toBeFalsy();
    expect(card.structuredContent).toMatchObject({
      downloads: [
        { format: "EPUB", url: "http://localhost:8080/get/EPUB/42/My_Books" },
        { format: "PDF", url: "http://localhost:8080/get/PDF/42/My_Books" },
      ],
      has_cover: false,
    });
    expect(parityGaps(card.structuredContent, textOf(card))).toEqual([]);
  });

  it("shows the cover of a remote Library behind a login, fetched once with the login", async () => {
    const replay = await startReplayServer({ login: { scheme: "basic", username: "reader", password: "pw" } });
    replays.push(replay);
    const settings = { ...fakeSettings, serverUrl: replay.url, username: "reader", password: "pw" };
    const client = await connect({ settings, serverWith: () => createContentServer(settings) });
    const found = await client.callTool({
      name: "calibre_get_book",
      arguments: { book_id: 8, library_id: "test-library" },
    });
    const card = await client.callTool({ name: "calibre_book_card", arguments: { handle: handleOf(found) } });
    expect(card.content).toContainEqual(expect.objectContaining({ type: "image", mimeType: "image/jpeg" }));
    expect(card.structuredContent).toMatchObject({ has_cover: true });
    const covers = replay.requests.filter((r) => r.target.startsWith("/get/thumb/8/") && r.authorization);
    expect(covers.map((r) => r.authorization?.split(" ")[0])).toEqual(["Basic"]);
  });
});

describe("calibre_book_card failures (#24 survivors)", () => {
  it("tells the model to get a fresh handle for a garbage one", async () => {
    const client = await connect({ server: shelf() });
    const card = await client.callTool({ name: "calibre_book_card", arguments: { handle: "garbage" } });
    expect(textOf(card)).toContain("Call calibre_find_books or calibre_get_book again");
  });

  it("names the Library a handle points at when it no longer exists", async () => {
    const client = await connect({ server: shelf() });
    const found = await client.callTool({ name: "calibre_get_book", arguments: { book_id: 42 } });
    const gone = new FakeContentServer({ info: { libraries: [aLibrary({ id: "Other" })], defaultLibraryId: "Other" } });
    const other = await connect({ server: gone });
    const card = await other.callTool({ name: "calibre_book_card", arguments: { handle: handleOf(found) } });
    expect(textOf(card)).toMatch(/^\[library_not_found\] .*My_Books/);
  });
});

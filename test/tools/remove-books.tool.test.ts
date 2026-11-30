// Tool seam (#34): calibre_remove_books through the in-memory MCP client over a FakeContentServer.
// A client that declares form elicitation gets the Preview as a form for the human, and the
// removal happens only on the human's yes (ADR-0003 points 1 and 2); a client that does not
// declare it, or a legacy connection whose capabilities are unknown, gets the in-band Preview and
// confirms with its confirmation token (point 3). Every fact is in the text too (ADR-0010).
import type { ElicitRequest, ElicitResult } from "@modelcontextprotocol/client";
import { afterEach, describe, expect, it } from "vitest";
import { z } from "zod";
import type { JsonObject } from "../../src/domain/kernel/json.js";
import { parityGaps } from "../catalog/channel-parity.js";
import { aBook, aLibrary } from "../fakes/builders.js";
import { FakeContentServer } from "../fakes/fake-content-server.js";
import { connectStdio, fakeSettings, type Connected, type Mode } from "../helpers.js";

const open: Connected[] = [];
afterEach(async () => {
  await Promise.all(open.splice(0).map((c) => c.close()));
});

const testLibrary = aLibrary({ id: "test-library", name: "test-library" });
const link = (id: number) => `${fakeSettings.serverUrl}/#book_id=${id}&library_id=test-library&panel=book_details`;

/** test-library with Book 3 (Sherlock Holmes) and Book 4 (The Federalist Papers). */
function shelf(): FakeContentServer {
  return new FakeContentServer({
    info: { libraries: [testLibrary], defaultLibraryId: testLibrary.id },
    books: {
      [testLibrary.id]: [
        aBook({ id: 3, title: "The Adventures of Sherlock Holmes", authors: ["Arthur Conan Doyle"] }),
        aBook({ id: 4, title: "The Federalist Papers", authors: ["Alexander Hamilton", "John Jay"] }),
      ],
    },
  });
}

interface Connection {
  mode?: Mode;
  /** The human's answer to each form; undefined = the client declares no elicitation. */
  answer?: ElicitResult;
}

/** A Write-gate-on connection; the forms the human saw are collected in `asked`. */
async function connect(server: FakeContentServer, { mode = { pin: "2026-07-28" }, answer }: Connection = {}) {
  const connected = await connectStdio(mode, [], {
    server,
    settings: { ...fakeSettings, writeEnabled: true },
    ...(answer && { clientCapabilities: { elicitation: { form: {} } } }),
  });
  open.push(connected);
  const asked: ElicitRequest["params"][] = [];
  if (answer) {
    connected.client.setRequestHandler("elicitation/create", (request) => {
      asked.push(request.params);
      return answer;
    });
  }
  return { client: connected.client, asked };
}

function textOf(result: { content: { type: string; text?: string }[] }): string {
  return result.content.map((c) => (c.type === "text" ? (c.text ?? "") : "")).join("\n");
}

const remove = (client: Connected["client"], args: JsonObject) =>
  client.callTool({ name: "calibre_remove_books", arguments: { library_id: "test-library", ...args } });

const left = async (server: FakeContentServer) => {
  const found = await server.bookSummaries("test-library", [3, 4]);
  return found.ok ? found.value.map((b) => b.id) : found;
};

describe("calibre_remove_books with elicitation", () => {
  it("asks the human with a form listing both titles, and removes both on their yes", async () => {
    const server = shelf();
    const { client, asked } = await connect(server, { answer: { action: "accept", content: { confirm: true } } });
    const result = await remove(client, { book_ids: [3, 4] });
    expect(asked).toHaveLength(1);
    expect(asked[0]?.message).toContain("The Adventures of Sherlock Holmes");
    expect(asked[0]?.message).toContain("The Federalist Papers");
    expect(asked[0]?.message).toContain(link(4));
    expect(result.isError).toBeFalsy();
    expect(textOf(result)).toMatch(/^Removed 2 Books \(in Calibre's trash\)/);
    expect(result.structuredContent).toMatchObject({
      outcome: "removed",
      library_id: "test-library",
      book_ids: [3, 4],
      books: [
        { book_id: 3, link: link(3) },
        { book_id: 4, link: link(4) },
      ],
      confirmation: null,
    });
    expect(parityGaps(result.structuredContent ?? {}, textOf(result))).toEqual([]);
    expect([server.deletions, await left(server)]).toEqual([[{ libraryId: "test-library", bookIds: [3, 4] }], []]);
  });

  it("removes nothing when the human declines, and says the Books stay", async () => {
    const server = shelf();
    const { client } = await connect(server, { answer: { action: "decline" } });
    const result = await remove(client, { book_ids: [3, 4] });
    expect(result.isError).toBeFalsy();
    expect(result.structuredContent).toMatchObject({ outcome: "declined", book_ids: [3, 4], books: [] });
    expect(textOf(result)).toContain("declined");
    expect(server.deletions).toEqual([]);
  });

  it("asks the human even when the model passes a confirmation of its own", async () => {
    const server = shelf();
    const { client, asked } = await connect(server, { answer: { action: "decline" } });
    await remove(client, { book_ids: [3], confirmation: "anything" });
    expect([asked.length, server.deletions]).toEqual([1, []]);
  });
});

describe("calibre_remove_books in-band", () => {
  it.each<[string, Mode]>([
    ["a client without elicitation", { pin: "2026-07-28" }],
    ["a legacy connection, whose capabilities are unknown", "legacy"],
  ])("gives %s the Preview with a confirmation, then removes on the call that passes it", async (_, mode) => {
    const server = shelf();
    const { client } = await connect(server, { mode });
    const preview = await remove(client, { book_ids: [3, 4, 999] });
    expect(preview.isError).toBeFalsy();
    const structured = preview.structuredContent ?? {};
    expect(structured).toMatchObject({
      outcome: "preview",
      book_ids: [3, 4],
      not_found: [999],
      expires_at: "2026-11-30T12:10:00.000Z",
    });
    const { confirmation } = z.object({ confirmation: z.string() }).parse(structured);
    expect(textOf(preview)).toContain(`confirmation "${confirmation}"`);
    expect(textOf(preview)).toContain("nothing removed yet");
    expect(parityGaps(structured, textOf(preview))).toEqual([]);
    expect(server.deletions).toEqual([]);

    const applied = await remove(client, { book_ids: [3, 4, 999], confirmation });
    expect(applied.isError).toBeFalsy();
    expect(applied.structuredContent).toMatchObject({ outcome: "removed", book_ids: [3, 4], not_found: [999] });
    expect(await left(server)).toEqual([]);
  });

  it("answers a forged confirmation with confirmation_invalid and removes nothing", async () => {
    const server = shelf();
    const { client } = await connect(server);
    const result = await remove(client, { book_ids: [3], confirmation: "eyJ2IjoxfQ.forged" });
    expect(result.isError).toBe(true);
    expect(textOf(result)).toMatch(/^\[confirmation_invalid\] /);
    expect(server.deletions).toEqual([]);
  });

  it("answers ids no Book has with book_not_found", async () => {
    const { client } = await connect(shelf());
    const result = await remove(client, { book_ids: [998, 999] });
    expect(textOf(result)).toMatch(/^\[book_not_found\] .*998, 999/);
  });
});

describe("calibre_remove_books in tools/list", () => {
  it("is listed with the Write gate on, destructive and idempotent, and absent with it off", async () => {
    const { client } = await connect(shelf());
    const { tools } = await client.listTools();
    const tool = tools.find((t) => t.name === "calibre_remove_books");
    expect(tool?.annotations).toEqual({
      readOnlyHint: false,
      destructiveHint: true,
      idempotentHint: true,
      openWorldHint: false,
    });
    const off = await connectStdio({ pin: "2026-07-28" }, [], { server: shelf() });
    open.push(off);
    expect((await off.client.listTools()).tools.map((t) => t.name)).not.toContain("calibre_remove_books");
  });
});

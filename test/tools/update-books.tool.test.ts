// Tool seam (#243): calibre_update_books through the in-memory MCP client over a FakeContentServer.
// A client that declares form elicitation gets the Preview as a form, and each Book is written only
// on the human's yes (ADR-0003); any other connection gets the in-band Preview and confirms with its
// confirmation token (ADR-0034). book_ids and query together are refused before anything is read
// (old #214). Every outcome and retry_ids are in the text too (ADR-0010).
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

/** Books 1 [Python], 2 [Python, to-check], 3 [] (ticket example 1). */
function shelf(): FakeContentServer {
  return new FakeContentServer({
    info: { libraries: [testLibrary], defaultLibraryId: testLibrary.id },
    books: {
      [testLibrary.id]: [
        aBook({ id: 1, title: "Fluent Python", authors: ["Luciano Ramalho"], tags: ["Python"] }),
        aBook({ id: 2, title: "Effective Python", authors: ["Brett Slatkin"], tags: ["Python", "to-check"] }),
        aBook({ id: 3, title: "Clean Architecture", authors: ["Robert C. Martin"], tags: [] }),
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

const update = (client: Connected["client"], args: JsonObject) =>
  client.callTool({ name: "calibre_update_books", arguments: { library_id: "test-library", ...args } });

const tagsOf = async (server: FakeContentServer, id: number) => {
  const found = await server.book("test-library", id);
  return found.ok ? found.value?.tags : found;
};

describe("calibre_update_books with elicitation", () => {
  it("asks the human with a form of the changing Books, and writes Books 1 and 3 on their yes", async () => {
    const server = shelf();
    const { client, asked } = await connect(server, { answer: { action: "accept", content: { confirm: true } } });
    const result = await update(client, { book_ids: [1, 2, 3], add_tags: ["to-check"] });
    expect(asked).toHaveLength(1);
    expect(asked[0]?.message).toContain("Fluent Python");
    expect(asked[0]?.message).toContain("Clean Architecture");
    expect(asked[0]?.message).toContain(link(3));
    expect(result.isError).toBeFalsy();
    expect(result.structuredContent).toMatchObject({
      outcome: "updated",
      library_id: "test-library",
      book_ids: [1, 2, 3],
      books: [
        {
          book_id: 1,
          outcome: "applied",
          link: link(1),
          changed: [{ field: "tags", before: ["Python"], after: ["Python", "to-check"] }],
        },
        { book_id: 2, outcome: "unchanged", changed: [] },
        { book_id: 3, outcome: "applied", changed: [{ field: "tags", before: [], after: ["to-check"] }] },
      ],
      retry_ids: [],
    });
    expect(parityGaps(result.structuredContent ?? {}, textOf(result))).toEqual([]);
    expect(server.writes.map((w) => w.bookId)).toEqual([1, 3]);
    expect([await tagsOf(server, 1), await tagsOf(server, 3)]).toEqual([["Python", "to-check"], ["to-check"]]);
  });

  it("writes nothing when the human declines", async () => {
    const server = shelf();
    const { client } = await connect(server, { answer: { action: "decline" } });
    const result = await update(client, { book_ids: [1, 3], remove_tags: ["python"] });
    expect(result.structuredContent).toMatchObject({ outcome: "declined", book_ids: [1, 3] });
    expect(server.writes).toEqual([]);
  });
});

describe("calibre_update_books refuses before anything is read", () => {
  it("answers book_ids and query together with invalid_input naming both, and writes nothing", async () => {
    const server = shelf();
    const { client, asked } = await connect(server, { answer: { action: "accept", content: { confirm: true } } });
    const result = await update(client, { book_ids: [1], query: "tags:Python", add_tags: ["to-check"] });
    expect(result.isError).toBe(true);
    expect(textOf(result)).toMatch(/^\[invalid_input\] .*book_ids.*query/);
    expect([asked, server.searches, server.writes]).toEqual([[], [], []]);
  });
});

describe("calibre_update_books in-band", () => {
  it.each<[string, Mode]>([
    ["a client without elicitation", { pin: "2026-07-28" }],
    ["a legacy connection, whose capabilities are unknown", "legacy"],
  ])("gives %s the Preview with a confirmation, then writes on the call that passes it", async (_, mode) => {
    const server = shelf();
    const { client } = await connect(server, { mode });
    const args = { book_ids: [1, 2, 3, 999], add_tags: ["to-check"] };
    const preview = await update(client, args);
    const structured = preview.structuredContent ?? {};
    expect(structured).toMatchObject({
      outcome: "preview",
      book_ids: [1, 3],
      unchanged: [2],
      not_found: [999],
      expires_at: "2026-11-30T12:10:00.000Z",
    });
    const { confirmation } = z.object({ confirmation: z.string() }).parse(structured);
    expect(textOf(preview)).toContain(`confirmation "${confirmation}"`);
    expect(textOf(preview)).toContain("nothing changed yet");
    expect(parityGaps(structured, textOf(preview))).toEqual([]);
    expect(server.writes).toEqual([]);

    const applied = await update(client, { ...args, confirmation });
    expect(applied.structuredContent).toMatchObject({ outcome: "updated", not_found: [999], retry_ids: [] });
    expect(server.writes.map((w) => w.bookId)).toEqual([1, 3]);
  });

  it("puts the failed and not attempted Books and retry_ids in the text when a write is refused", async () => {
    const server = shelf();
    const { client } = await connect(server);
    const preview = await update(client, { book_ids: [1, 3], add_tags: ["x"] });
    const { confirmation } = z.object({ confirmation: z.string() }).parse(preview.structuredContent);
    const url = fakeSettings.serverUrl;
    server.failNext("setFields", { code: "write_access_denied", retryable: false, url, reason: "read-only" });
    const applied = await update(client, { book_ids: [1, 3], add_tags: ["x"], confirmation });
    expect(applied.structuredContent).toMatchObject({
      books: [
        { book_id: 1, outcome: "failed", error_code: "write_access_denied" },
        { book_id: 3, outcome: "not_attempted" },
      ],
      retry_ids: [1, 3],
    });
    expect(textOf(applied)).toContain("retry_ids: 1, 3");
    expect(parityGaps(applied.structuredContent ?? {}, textOf(applied))).toEqual([]);
  });

  it("says nothing would change and asks no confirmation when every Book already is so", async () => {
    const { client } = await connect(shelf());
    const result = await update(client, { book_ids: [2], add_tags: ["TO-CHECK"] });
    expect(result.isError).toBeFalsy();
    expect(result.structuredContent).toMatchObject({
      outcome: "nothing_to_change",
      unchanged: [2],
      confirmation: null,
    });
  });
});

describe("calibre_update_books in tools/list", () => {
  it("is listed with the Write gate on, destructive and idempotent, and absent with it off", async () => {
    const { client } = await connect(shelf());
    const { tools } = await client.listTools();
    const tool = tools.find((t) => t.name === "calibre_update_books");
    expect(tool?.title).toBe("Update many books");
    expect(tool?.description).toMatch(/^Change tags or other metadata of many books at once/);
    expect(tool?.annotations).toEqual({
      readOnlyHint: false,
      destructiveHint: true,
      idempotentHint: true,
      openWorldHint: false,
    });
    const off = await connectStdio({ pin: "2026-07-28" }, [], { server: shelf() });
    open.push(off);
    expect((await off.client.listTools()).tools.map((t) => t.name)).not.toContain("calibre_update_books");
  });
});

// Added after the #243 mutation run: the facts the Server log gets for the form round and for a
// refused call, the unchanged Books and joined authors of an applied change, and the failures only
// this tool maps to text.
describe("calibre_update_books: what each round reports", () => {
  const PREFIX = "[calibre-mcp] ";
  const toolCallMeta = z.object({
    msg: z.literal("tool call"),
    meta: z.object({ libraryId: z.string().optional(), bookIds: z.array(z.number()).optional() }),
  });

  async function loggedMetas(args: JsonObject) {
    const lines: string[] = [];
    const connected = await connectStdio({ pin: "2026-07-28" }, [], {
      server: shelf(),
      settings: { ...fakeSettings, writeEnabled: true },
      clientCapabilities: { elicitation: { form: {} } },
      logWriter: (line) => void lines.push(line),
    });
    open.push(connected);
    connected.client.setRequestHandler("elicitation/create", () => ({ action: "accept", content: { confirm: true } }));
    await update(connected.client, args);
    return lines.flatMap((line) => {
      const parsed = toolCallMeta.safeParse(JSON.parse(line.slice(PREFIX.length)));
      return parsed.success ? [parsed.data.meta] : [];
    });
  }

  it("logs the Library and the changing Books of the form round, then every Book of the writes", async () => {
    expect(await loggedMetas({ book_ids: [1, 2, 3], add_tags: ["to-check"] })).toEqual([
      { libraryId: "test-library", bookIds: [1, 3] },
      { libraryId: "test-library", bookIds: [1, 2, 3] },
    ]);
  });

  it("logs no Book and no Library for a refused call that names none", async () => {
    expect(await loggedMetas({ add_tags: ["to-check"] })).toEqual([{}]);
  });

  it("lists the unchanged Books of an applied change, and each Book's authors joined", async () => {
    const server = shelf();
    const { client } = await connect(server, { answer: { action: "accept", content: { confirm: true } } });
    const result = await update(client, { book_ids: [1, 2, 3], add_tags: ["to-check"] });
    expect(result.structuredContent).toMatchObject({ unchanged: [2] });
    const many = new FakeContentServer({
      info: { libraries: [testLibrary], defaultLibraryId: testLibrary.id },
      books: { [testLibrary.id]: [aBook({ id: 5, authors: ["Ann One", "Bob Two"], tags: [] })] },
    });
    const preview = await update((await connect(many)).client, { book_ids: [5], add_tags: ["x"] });
    expect(JSON.stringify(preview.structuredContent)).toContain("Ann One, Bob Two");
  });

  it("answers a confirmation for another change with confirmation_invalid in its own words", async () => {
    const { client } = await connect(shelf());
    const preview = await update(client, { book_ids: [1], add_tags: ["a"] });
    const { confirmation } = z.object({ confirmation: z.string() }).parse(preview.structuredContent);
    const result = await update(client, { book_ids: [1], add_tags: ["b"], confirmation });
    expect(textOf(result)).toMatch(/^\[confirmation_invalid\] The confirmation is for other book_ids, other add_tags/);
  });

  it("answers ids no Book has with book_not_found, and an unknown Library with library_not_found", async () => {
    const { client } = await connect(shelf());
    const missing = await update(client, { book_ids: [998, 999], add_tags: ["x"] });
    const nowhere = await update(client, { book_ids: [1], add_tags: ["x"], library_id: "Nope" });
    expect(textOf(missing)).toMatch(/^\[book_not_found\] .*998, 999/);
    expect(textOf(nowhere)).toMatch(/^\[library_not_found\] .*test-library/);
  });

  it("marks an applied Book whose answer was lost and a read confirmed as confirmed_by_reread (code review)", async () => {
    const server = shelf();
    const { client } = await connect(server);
    const preview = await update(client, { book_ids: [3], add_tags: ["x"] });
    const { confirmation } = z.object({ confirmation: z.string() }).parse(preview.structuredContent);
    const url = fakeSettings.serverUrl;
    server.failNext("setFields", { code: "write_unconfirmed", retryable: false, url }, { afterApplying: true });
    const applied = await update(client, { book_ids: [3], add_tags: ["x"], confirmation });
    expect(applied.structuredContent).toMatchObject({
      books: [{ book_id: 3, outcome: "applied", confirmed_by_reread: true }],
    });
    expect(preview.structuredContent).toMatchObject({ books: [{ confirmed_by_reread: false }] });
  });
});

// Tool seam (#431): a custom date column is written, checked and shown as the calendar day the human
// set. The recorded write sets `#read` to 2026-03-01 on Book 13, which held none; Calibre answers
// `2026-02-28T22:00:00+00:00` (local midnight at UTC+2). Book 12's recorded `#read` is that instant.
import { afterEach, describe, expect, it } from "vitest";
import { z } from "zod";
import { createContentServerPorts } from "../../src/adapters/content-server/content-server-writes.js";
import type { Book } from "../../src/domain/book/book.js";
import type { JsonObject } from "../../src/domain/kernel/json.js";
import { aBook, aLibrary } from "../fakes/builders.js";
import { FakeContentServer } from "../fakes/fake-content-server.js";
import { startReplayServer, type Canned, type ReplayServer } from "../fakes/replay-server.js";
import { connectStdio, fakeSettings, type Connected } from "../helpers.js";

const open: Connected[] = [];
const replays: ReplayServer[] = [];
afterEach(async () => {
  await Promise.all(open.splice(0).map((c) => c.close()));
  await Promise.all(replays.splice(0).map((r) => r.close()));
});

const textOf = (result: { content: unknown }): string =>
  z
    .array(z.object({ type: z.string(), text: z.string().optional() }))
    .parse(result.content)
    .map((c) => c.text ?? "")
    .join("\n");

/** An MCP client over the real ports on the replay server; `setFields` answers a write when given. */
async function overReplay(setFields?: Canned) {
  const replay = await startReplayServer({
    intercept: (target, _attempt, method) =>
      setFields && method === "POST" && target.startsWith("/cdb/set-fields/") ? setFields : undefined,
  });
  replays.push(replay);
  const settings = { ...fakeSettings, serverUrl: replay.url, writeEnabled: true };
  const { server, writes } = createContentServerPorts(settings);
  const connected = await connectStdio({ pin: "2026-07-28" }, [], { settings, server, writes });
  open.push(connected);
  return connected.client;
}

const library = aLibrary({ id: "test-library", name: "test-library" });

/** An MCP client over a fake holding `book`, with what reached its write port. */
async function overFake(book: Book) {
  const server = new FakeContentServer({
    info: { libraries: [library], defaultLibraryId: library.id },
    books: { [library.id]: [book] },
  });
  const connected = await connectStdio({ pin: "2026-07-28" }, [], {
    server,
    settings: { ...fakeSettings, writeEnabled: true },
  });
  open.push(connected);
  return { client: connected.client, server };
}

const readOn = (value: string | null, over: Partial<Book> = {}) =>
  aBook({ id: 12, customFields: [{ key: "#read", name: "Read", datatype: "datetime", value }], ...over });

describe("calibre_update_book writing a custom date (#431)", () => {
  it("reports the recorded write of #read on Book 13 as the day set, in the text and in structuredContent", async () => {
    const client = await overReplay();
    const result = await client.callTool({
      name: "calibre_update_book",
      arguments: { book_id: 13, library_id: "test-library", custom_fields: { "#read": "2026-03-01" } },
    });
    expect(result.structuredContent).toMatchObject({
      changed: [{ field: "#read", before: null, after: "2026-03-01" }],
      confirmed_by_reread: false,
    });
    expect(textOf(result)).toContain('- #read: null → "2026-03-01"');
  });

  it("confirms by re-read a write whose answer was lost when Book 12 reads back the day", async () => {
    const client = await overReplay({ status: 500 });
    const result = await client.callTool({
      name: "calibre_update_book",
      arguments: { book_id: 12, library_id: "test-library", custom_fields: { "#read": "2026-03-01" } },
    });
    expect(textOf(result)).toContain("Confirmed by re-read");
    expect(result.structuredContent).toMatchObject({ changed: [], confirmed_by_reread: true });
  });

  it("shows pubdate as days, before and after", async () => {
    const { client } = await overFake(readOn(null, { published: "2018-12-30T22:00:00+00:00" }));
    const result = await client.callTool({
      name: "calibre_update_book",
      arguments: { book_id: 12, library_id: "test-library", pubdate: "2020-05-17" },
    });
    expect(result.structuredContent).toMatchObject({
      changed: [{ field: "pubdate", before: "2018-12-31", after: "2020-05-17" }],
    });
    expect(textOf(result)).toContain('- pubdate: "2018-12-31" → "2020-05-17"');
  });

  it.each(["2026-03-01T10:00", "May 2020"])("refuses %j before any write or lookup", async (value) => {
    const { client, server } = await overFake(readOn(null));
    const result = await client.callTool({
      name: "calibre_update_book",
      arguments: { book_id: 12, library_id: "test-library", custom_fields: { "#read": value } },
    });
    expect([textOf(result), server.writes, server.categoryCalls]).toEqual([
      `[invalid_input] #read "${value}" is not a date a custom date column takes. Pass a day (2026-03-01), a year (2026) or a year-month (2026-03), with no time of day, or "" or null to clear it.`,
      [],
      [],
    ]);
  });
});

/** calibre_update_books arguments on Book 12 with `fields`. */
const args = (fields: JsonObject): JsonObject => ({ library_id: "test-library", book_ids: [12], ...fields });

describe("calibre_update_books writing a custom date (#431)", () => {
  it("lists no change on a Book that already holds the day", async () => {
    const { client } = await overFake(readOn("2026-02-28T22:00:00+00:00"));
    const preview = await client.callTool({
      name: "calibre_update_books",
      arguments: args({ custom_fields: { "#read": "2026-03-01" } }),
    });
    expect(preview.structuredContent).toMatchObject({ outcome: "nothing_to_change", unchanged: [12] });
  });

  it("previews a custom date and pubdate as days", async () => {
    const { client } = await overFake(readOn("2026-02-28T22:00:00+00:00", { published: "2018-12-30T22:00:00+00:00" }));
    const preview = await client.callTool({
      name: "calibre_update_books",
      arguments: args({ pubdate: "2020-05", custom_fields: { "#read": "2026-03-02" } }),
    });
    expect(textOf(preview)).toContain(
      '- Book 12: pubdate "2018-12-31" → "2020-05-01"; #read "2026-03-01" → "2026-03-02" (',
    );
  });

  it("refuses a time of day before any Preview", async () => {
    const { client, server } = await overFake(readOn(null));
    const result = await client.callTool({
      name: "calibre_update_books",
      arguments: args({ custom_fields: { "#read": "2026-03-01T10:00:00Z" } }),
    });
    expect([result.isError, server.writes]).toEqual([true, []]);
    expect(textOf(result)).toContain('#read "2026-03-01T10:00:00Z" is not a date a custom date column takes.');
  });
});

// Added after the #431 Spec review: the applied report shows the days too, and a custom date is
// refused before the tags of the same call cost a lookup.
describe("calibre_update_books applying a custom date (#431)", () => {
  it("reports the applied change as days", async () => {
    const { client } = await overFake(readOn("2026-02-28T22:00:00+00:00"));
    const change = args({ custom_fields: { "#read": "2026-03-02" } });
    const preview = await client.callTool({ name: "calibre_update_books", arguments: change });
    const confirmation = z.object({ confirmation: z.string() }).parse(preview.structuredContent).confirmation;
    const applied = await client.callTool({ name: "calibre_update_books", arguments: { ...change, confirmation } });
    expect(textOf(applied)).toContain('#read "2026-03-01" → "2026-03-02"');
    expect(applied.structuredContent).toMatchObject({
      books: [{ book_id: 12, changed: [{ field: "#read", before: "2026-03-01", after: "2026-03-02" }] }],
    });
  });
});

describe("calibre_update_book refusing a custom date with tags in the same call (#431)", () => {
  it("refuses it before the tags are looked up", async () => {
    const { client, server } = await overFake(readOn(null));
    const result = await client.callTool({
      name: "calibre_update_book",
      arguments: { book_id: 12, library_id: "test-library", tags: ["Unheard"], custom_fields: { "#read": "May 2020" } },
    });
    expect(textOf(result)).toContain('[invalid_input] #read "May 2020" is not a date');
    expect([server.categoryCalls, server.searches, server.writes]).toEqual([[], [], []]);
  });
});

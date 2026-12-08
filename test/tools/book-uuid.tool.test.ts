// Tool seam (#473): the single-Book read tools take a Book's uuid wherever they take its book_id.
// The Books are the Test library's, read by the real adapter from its recordings; Book text comes
// from a FakeBookTextSource, since converting a recorded file is not what is under test.
import { afterEach, describe, expect, it } from "vitest";
import { z } from "zod";
import { createContentServer } from "../../src/adapters/content-server/content-server.js";
import { BOOK_TEXT_SOURCE } from "../../src/app/ports/book-text.js";
import { BOOK_VIEWER, NONCE_SOURCE } from "../../src/app/ports/runtime.js";
import type { JsonObject } from "../../src/domain/kernel/json.js";
import { FakeBookTextSource } from "../fakes/fake-book-text-source.js";
import { FakeBookViewer } from "../fakes/fake-book-viewer.js";
import { FakeNonceSource } from "../fakes/fake-nonce-source.js";
import type { Recording } from "../fakes/recording.js";
import { startReplayServer, type ReplayServer } from "../fakes/replay-server.js";
import { connectStdio, fakeSettings, type Connected } from "../helpers.js";

const open: Connected[] = [];
const replays: ReplayServer[] = [];
afterEach(async () => {
  await Promise.all(open.splice(0).map((c) => c.close()));
  await Promise.all(replays.splice(0).map((r) => r.close()));
});

/** Book 3's uuid and Book 8's, as the recordings of the Test library hold them. */
const BOOK_3 = "7daa1264-a587-4de8-9f94-0939b63d9890";
const BOOK_8 = "49a35c58-b716-4fa3-b171-8f7e5e1478be";
const NO_BOOK = "11111111-2222-4333-8444-555555555555";

/** The adapter's uuid search, hand-made for the uuids nobody recorded: the Book ids it finds. */
function uuidSearch(uuid: string, ids: number[]): Recording {
  return {
    target: `/ajax/search/test-library?query=${encodeURIComponent(`uuid:"=${uuid}"`)}&num=1`,
    status: 200,
    headers: { "content-type": "application/json; charset=UTF-8" },
    json: { total_num: ids.length, book_ids: ids, offset: 0, num: ids.length, sort: "title", sort_order: "asc" },
  };
}

const TEXT = Array.from({ length: 1000 }, (_, i) => `S${String(i).padStart(4, "0")} xxx `).join("");

async function connect(lines: string[] = []): Promise<Connected["client"]> {
  const replay = await startReplayServer({ extraRecordings: [uuidSearch(BOOK_8, [8]), uuidSearch(NO_BOOK, [])] });
  replays.push(replay);
  const settings = { ...fakeSettings, serverUrl: replay.url };
  const connected = await connectStdio({ pin: "2026-07-28" }, [], {
    settings,
    serverWith: () => createContentServer(settings),
    logWriter: (line) => void lines.push(line),
    providerOverrides: [
      { token: NONCE_SOURCE, value: new FakeNonceSource() },
      { token: BOOK_VIEWER, value: new FakeBookViewer() },
      { token: BOOK_TEXT_SOURCE, value: new FakeBookTextSource({ "test-library/3": { epub: TEXT } }) },
    ],
  });
  open.push(connected);
  return connected.client;
}

/** One call on a fresh connection, so both of a pair get the same fence nonce. */
async function call(name: string, args: JsonObject) {
  const client = await connect();
  return client.callTool({ name, arguments: { library_id: "test-library", ...args } });
}

const CASES: { name: string; id: number; uuid: string; args: JsonObject }[] = [
  { name: "calibre_read_book", id: 3, uuid: BOOK_3, args: { max_chars: 4000 } },
  { name: "calibre_search_in_book", id: 3, uuid: BOOK_3, args: { query: "S0007" } },
  { name: "calibre_get_book_outline", id: 3, uuid: BOOK_3, args: {} },
  { name: "calibre_search_annotations", id: 8, uuid: BOOK_8, args: {} },
  { name: "calibre_open_book", id: 3, uuid: BOOK_3, args: {} },
];

describe("a Book named by its uuid", () => {
  it.each(CASES)("$name gives the same result as its book_id, bare or as uuid:", async ({ name, id, uuid, args }) => {
    const byId = await call(name, { ...args, book_id: id });
    expect(byId.isError).toBeFalsy();
    for (const ref of [uuid, `uuid:${uuid}`]) {
      expect(await call(name, { ...args, book_id: ref })).toEqual(byId);
    }
  });

  it.each(CASES)("$name answers an unknown uuid or string with book_not_found and logs no Book id", async (c) => {
    const lines: string[] = [];
    const client = await connect(lines);
    for (const ref of [NO_BOOK, "Fluent Python"]) {
      const result = await client.callTool({
        name: c.name,
        arguments: { ...c.args, library_id: "test-library", book_id: ref },
      });
      expect(result.isError).toBe(true);
      expect(result.content).toEqual([
        {
          type: "text",
          text:
            `[book_not_found] Library test-library has no Book with id ${ref}. Find the Book with ` +
            "calibre_find_books (by title, author or tag) and pass the book_id it gives. If the Book may be in " +
            "another Library, pass library_id as one of the Library IDs calibre_list_libraries gives.",
        },
      ]);
    }
    // every Server log line opens with the adapter's prefix, ahead of its JSON
    lines.splice(0, lines.length, ...lines.map((line) => line.slice("[calibre-mcp] ".length)));
    const calls = z.object({ msg: z.string(), meta: z.looseObject({}).optional() });
    const logged = lines.flatMap((line) => {
      const { msg, meta } = calls.parse(JSON.parse(line));
      return msg === "tool call" ? [meta?.["bookIds"] ?? []] : [];
    });
    expect(logged).toHaveLength(2);
    expect(logged.flat()).toEqual([]);
  });
});

const cursorOf = (result: { structuredContent?: unknown }): string =>
  z.object({ next_cursor: z.string() }).parse(result.structuredContent).next_cursor;

describe("a Cursor of a call made with a uuid", () => {
  it("continues calibre_read_book with the uuid and with the id", async () => {
    const first = await call("calibre_read_book", { book_id: BOOK_3, max_chars: 4000 });
    for (const book_id of [BOOK_3, 3]) {
      const next = await call("calibre_read_book", { book_id, cursor: cursorOf(first), max_chars: 4000 });
      expect(next.structuredContent).toMatchObject({ book_id: 3, start: 4000 });
    }
  });

  it.each([
    { name: "calibre_read_book", args: { max_chars: 4000 } },
    { name: "calibre_search_in_book", args: { query: "xxx", limit: 5 } },
    { name: "calibre_search_annotations", args: { limit: 1 } },
  ])("$name continues it, and refuses it for another Book's uuid", async ({ name, args }) => {
    const annotations = name === "calibre_search_annotations";
    const [own, other] = annotations ? [BOOK_8, BOOK_3] : [BOOK_3, BOOK_8];
    const cursor = cursorOf(await call(name, { ...args, book_id: own }));
    expect((await call(name, { ...args, book_id: own, cursor })).isError).toBeFalsy();
    const refused = await call(name, { ...args, book_id: other, cursor });
    expect(refused.isError).toBe(true);
    expect(JSON.stringify(refused.content)).toContain("[invalid_cursor]");
  });
});

describe("what a call by uuid says besides its result", () => {
  it.each([
    { name: "calibre_read_book", args: {}, words: "continues another Book, Format or Library" },
    { name: "calibre_search_in_book", args: { query: "xxx", limit: 5 }, words: "continues another search" },
    { name: "calibre_search_annotations", args: { limit: 1 }, words: "continues a different search" },
  ])("$name says why it refused another Book's uuid", async ({ name, args, words }) => {
    const annotations = name === "calibre_search_annotations";
    const [own, other] = annotations ? [BOOK_8, BOOK_3] : [BOOK_3, BOOK_8];
    const cursor = cursorOf(await call(name, { ...args, book_id: own }));
    const refused = await call(name, { ...args, book_id: other, cursor });
    expect(JSON.stringify(refused.content)).toContain(words);
  });

  it("logs the Book id calibre_search_annotations resolved the uuid to", async () => {
    const lines: string[] = [];
    const client = await connect(lines);
    await client.callTool({
      name: "calibre_search_annotations",
      arguments: { library_id: "test-library", book_id: BOOK_8, limit: 1 },
    });
    expect(lines.find((line) => line.includes('"tool call"'))).toContain('"bookIds":[8]');
  });
});

describe("the book_id parameter", () => {
  // calibre_search_annotations is left out: its book_id is optional
  it.each([
    "calibre_get_book",
    "calibre_read_book",
    "calibre_search_in_book",
    "calibre_get_book_outline",
    "calibre_open_book",
  ])("%s lists it as required", async (name) => {
    const { tools } = await (await connect()).listTools();
    expect(tools.find((t) => t.name === name)?.inputSchema.required).toContain("book_id");
  });

  it("still reads a numeric string such as 3.0 as the number", async () => {
    expect(await call("calibre_open_book", { book_id: "3.0" })).toEqual(
      await call("calibre_open_book", { book_id: 3 }),
    );
  });
});

describe("a book_id that is no whole number", () => {
  it("names no Book, so 1.5 as a string is book_not_found", async () => {
    const result = await call("calibre_open_book", { book_id: "1.5" });
    expect(JSON.stringify(result.content)).toContain("[book_not_found] Library test-library has no Book with id 1.5.");
  });
});

// MCP client seam (#898): a model asked to clear a Field sometimes passes a JSON-encoded empty
// string, two double-quote characters. Both update tools read it as "", over a FakeContentServer.
import { afterEach, describe, expect, it } from "vitest";
import { z } from "zod";
import type { JsonObject } from "../../src/domain/kernel/json.js";
import { aBook, aLibrary } from "../fakes/builders.js";
import { FakeContentServer } from "../fakes/fake-content-server.js";
import { connectStdio, fakeSettings, type Connected } from "../helpers.js";

const open: Connected[] = [];
afterEach(async () => {
  await Promise.all(open.splice(0).map((c) => c.close()));
});

const LIB = "test-library";
const QUOTES = '""';

const filled = () =>
  aBook({
    id: 21,
    title: "Dead Souls",
    authorSort: "Gogol, Nikolai",
    publisher: "Penguin",
    series: { name: "Classics", index: 2 },
    published: "2004-01-01T00:00:00+00:00",
    comments: "<p>An old description.</p>",
  });

async function connect(): Promise<{ client: Connected["client"]; server: FakeContentServer }> {
  const server = new FakeContentServer({
    info: { libraries: [aLibrary({ id: LIB, name: LIB })], defaultLibraryId: LIB },
    books: { [LIB]: [filled()] },
  });
  const connected = await connectStdio({ pin: "2026-07-28" }, [], {
    server,
    settings: { ...fakeSettings, writeEnabled: true },
  });
  open.push(connected);
  return { client: connected.client, server };
}

async function call(client: Connected["client"], name: string, args: JsonObject) {
  const result = await client.callTool({ name, arguments: { library_id: LIB, ...args } });
  return { isError: result.isError ?? false, content: result.content, structured: result.structuredContent };
}

const update = async (args: JsonObject) => {
  const { client } = await connect();
  return call(client, "calibre_update_book", { book_id: 21, ...args });
};

// each call draws its own nonce for the Untrusted fence, and each built Book its own uuid
const comparable = (value: unknown) =>
  JSON.stringify(value)
    .replaceAll(/untrusted [0-9a-f]{8}/gu, "untrusted")
    .replaceAll(/"uuid":"[0-9a-f-]+"/gu, '"uuid":""');

describe("calibre_update_book with two quote characters (#898)", () => {
  it.each(["comments", "author_sort", "publisher", "series", "pubdate"])('clears %s as "" does', async (name) => {
    const cleared = await update({ [name]: QUOTES });
    expect(cleared.isError).toBe(false);
    expect(cleared.structured).toMatchObject({ changed: [{ after: null }] });
    expect(comparable(cleared)).toBe(comparable(await update({ [name]: "" })));
  });

  it("stores no paragraph of quotes in the Comments", async () => {
    const { client, server } = await connect();
    await call(client, "calibre_update_book", { book_id: 21, comments: QUOTES });
    const read = await server.book(LIB, 21);
    expect(read.ok && read.value?.comments).toBeFalsy();
  });

  it.each([
    ["comments", "''", "<p>&#39;&#39;</p>"],
    ["comments", '<p>""</p>', "<p>&quot;&quot;</p>"],
    ["comments", 'He said "no".', "<p>He said &quot;no&quot;.</p>"],
    ["publisher", "''", "''"],
    ["publisher", '"" ', '""'],
  ])("writes %s %j as text", async (name, value, stored) => {
    const { client, server } = await connect();
    await call(client, "calibre_update_book", { book_id: 21, [name]: value });
    const read = await server.book(LIB, 21);
    expect(read.ok && read.value).toMatchObject({ [name]: stored });
  });
});

describe("calibre_update_books with two quote characters (#898)", () => {
  it.each(["publisher", "series", "pubdate"])('treats %s as "" in the Preview and the write', async (name) => {
    const run = async (value: string) => {
      const { client, server } = await connect();
      const preview = await call(client, "calibre_update_books", { book_ids: [21], [name]: value });
      const { confirmation } = z.object({ confirmation: z.string() }).parse(preview.structured);
      const applied = await call(client, "calibre_update_books", { book_ids: [21], [name]: value, confirmation });
      return { preview: preview.structured, applied: applied.structured, after: await server.book(LIB, 21) };
    };
    const quoted = await run(QUOTES);
    const empty = await run("");
    const booksOf = (report: unknown) => comparable(z.object({ books: z.array(z.unknown()) }).parse(report).books);
    expect(quoted.preview).toMatchObject({ outcome: "preview" });
    expect(booksOf(quoted.preview)).toBe(booksOf(empty.preview));
    expect(quoted.applied).toMatchObject({ outcome: "updated" });
    expect(comparable(quoted.after)).toBe(comparable(empty.after));
  });
});

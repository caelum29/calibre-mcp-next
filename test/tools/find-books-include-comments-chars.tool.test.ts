// Tool seam (#681): calibre_find_books cuts each Comment at the call's `comments_chars` and says
// what to fix when it refuses one.
import { afterEach, describe, expect, it } from "vitest";
import { z } from "zod";
import { NONCE_SOURCE } from "../../src/app/ports/runtime.js";
import { aBook, aLibrary } from "../fakes/builders.js";
import { FakeContentServer } from "../fakes/fake-content-server.js";
import { FakeNonceSource, fakeNonce } from "../fakes/fake-nonce-source.js";
import { connectStdio, type Connected } from "../helpers.js";

const open: Connected[] = [];
afterEach(async () => {
  await Promise.all(open.splice(0).map((c) => c.close()));
});

const myBooks = aLibrary({ id: "My_Books", name: "My Books" });
const books = [
  aBook({ id: 7, title: "Mort", comments: `<p>${"x".repeat(1200)}</p>` }),
  aBook({ id: 9, title: "Sourcery", comments: `<p>${"y".repeat(1200)}</p>` }),
];

async function connect(): Promise<Connected["client"]> {
  const server = new FakeContentServer({
    info: { libraries: [myBooks], defaultLibraryId: myBooks.id },
    books: { [myBooks.id]: books },
  });
  const providerOverrides = [{ token: NONCE_SOURCE, value: new FakeNonceSource() }];
  const connected = await connectStdio({ pin: "2026-07-28" }, [], { server, providerOverrides });
  open.push(connected);
  return connected.client;
}

type Args = {
  include?: string;
  comments_chars?: number | string;
  limit?: number;
  query?: string;
  cursor?: string | null;
};

async function call(args: Args, client?: Connected["client"]) {
  const result = await (client ?? (await connect())).callTool({ name: "calibre_find_books", arguments: args });
  const text = z
    .array(z.object({ text: z.string() }))
    .parse(result.content)
    .map((c) => c.text)
    .join("\n");
  return { text, isError: result.isError ?? false, structured: result.structuredContent };
}

const page = z.object({
  books: z.array(z.object({ book_id: z.number(), fields: z.record(z.string(), z.string()).optional() })),
  next_cursor: z.string().nullable(),
});

const fenced = (text: string, nonce = 1): string =>
  `[untrusted ${fakeNonce(nonce)}]\n${text}\n[/untrusted ${fakeNonce(nonce)}]`;

describe("calibre_find_books comments_chars (#681)", () => {
  it.each([20, 1000])("cuts each Comment at %i characters in both channels", async (chars) => {
    const found = await call({ include: "comments", comments_chars: chars, limit: 2 });
    const excerpt = (letter: string) => `${letter.repeat(chars)}…`;
    expect(found.text).toContain(fenced(`Book 7: ${excerpt("x")}\nBook 9: ${excerpt("y")}`));
    expect(page.parse(found.structured).books.map((b) => b.fields)).toEqual([
      { comments: fenced(excerpt("x")) },
      { comments: fenced(excerpt("y")) },
    ]);
  });

  it("takes comments_chars as a numeric string", async () => {
    const found = await call({ include: "comments", comments_chars: "30", limit: 1 });
    expect(found.text).toContain(`Book 7: ${"x".repeat(30)}…\n`);
  });

  it("keeps the length on page 2 from the Cursor alone", async () => {
    const client = await connect();
    const first = page.parse((await call({ include: "comments", comments_chars: 40, limit: 1 }, client)).structured);
    const second = await call({ cursor: first.next_cursor, limit: 1 }, client);
    expect(second.text).toContain(fenced(`Book 9: ${"y".repeat(40)}…`, 2));
  });
});

describe("calibre_find_books comments_chars refusals (#681)", () => {
  it.each([19, 1001])("refuses %i with the range", async (chars) => {
    expect(await call({ include: "comments", comments_chars: chars, limit: 2 })).toMatchObject({
      isError: true,
      text: `[invalid_input] comments_chars is ${chars}: it takes 20 to 1,000 characters of each Book's Comments. Pass a number in that range, or leave it out for 150.`,
    });
  });

  it("refuses comments_chars without comments in include", async () => {
    expect(await call({ include: "rating", comments_chars: 300 })).toMatchObject({
      isError: true,
      text: '[invalid_input] comments_chars sets how much of each Book\'s Comments a page shows, and this call shows none. Add comments to include, e.g. include "comments", or leave comments_chars out.',
    });
  });

  it("accepts 10,000 characters of Comments on a page", async () => {
    expect((await call({ include: "comments", comments_chars: 1000, limit: 10 })).isError).toBe(false);
  });

  it("refuses more than 10,000, naming both numbers to lower", async () => {
    expect(await call({ include: "comments", comments_chars: 910, limit: 11 })).toMatchObject({
      isError: true,
      text: "[invalid_input] comments_chars 910 times limit 11 is 10,010 characters of Comments, and a page holds at most 10,000. Lower one of them: comments_chars to 909, or limit to 10.",
    });
  });

  it("refuses a Cursor repeated with another comments_chars, naming it", async () => {
    const client = await connect();
    const first = page.parse((await call({ include: "comments", comments_chars: 40, limit: 1 }, client)).structured);
    expect(await call({ cursor: first.next_cursor, comments_chars: 50, limit: 1 }, client)).toMatchObject({
      isError: true,
      text: "[invalid_cursor] This cursor continues a different search (another comments_chars). Pass only the cursor, or the same query, sort, include, comments_chars and library_id it came from, or search again without one.",
    });
  });

  it("names comments_chars beside the query when both differ", async () => {
    const client = await connect();
    const first = page.parse((await call({ include: "comments", comments_chars: 40, limit: 1 }, client)).structured);
    expect(
      await call({ cursor: first.next_cursor, query: "title:x", comments_chars: 50, limit: 1 }, client),
    ).toMatchObject({
      isError: true,
      text: "[invalid_cursor] This cursor continues a different search (another query, sort, include, comments_chars or library_id). Pass only the cursor, or the same query, sort, include, comments_chars and library_id it came from, or search again without one.",
    });
  });
});

describe("calibre_find_books comments_chars in tools/list (#681)", () => {
  it("lists the parameter with its range and default", async () => {
    const { tools } = await (await connect()).listTools();
    const tool = tools.find((t) => t.name === "calibre_find_books");
    expect(tool?.inputSchema.properties?.["comments_chars"]).toMatchObject({
      type: "integer",
      description: expect.stringMatching(/20 to 1,000; default 150/),
    });
  });
});

describe("calibre_find_books comments_chars budget on a Cursor (#681)", () => {
  // Another comments_chars with a Cursor is refused, so lowering it is no fix here.
  it.each([{}, { comments_chars: 1000 }])("names the limit to pass, beside %j", async (repeated) => {
    const client = await connect();
    const first = page.parse((await call({ include: "comments", comments_chars: 1000, limit: 1 }, client)).structured);
    expect(await call({ cursor: first.next_cursor, ...repeated, limit: 11 }, client)).toMatchObject({
      isError: true,
      text: "[invalid_input] comments_chars 1000 times limit 11 is 11,000 characters of Comments, and a page holds at most 10,000. Pass limit 10 or less with this cursor, or search again without it and with a lower comments_chars.",
    });
  });
});

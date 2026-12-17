// Tool seam (#678): calibre_find_books names `include` in one line of the text of a page with two or
// more Books, and nowhere else: not on other pages and not in structuredContent (ADR-0050).
import { afterEach, describe, expect, it } from "vitest";
import { z } from "zod";
import type { Book } from "../../src/domain/book/book.js";
import { aBook, aLibrary } from "../fakes/builders.js";
import { FakeContentServer } from "../fakes/fake-content-server.js";
import { connectStdio, type Connected } from "../helpers.js";

const open: Connected[] = [];
afterEach(async () => {
  await Promise.all(open.splice(0).map((c) => c.close()));
});

const myBooks = aLibrary({ id: "My_Books", name: "My Books" });

async function connect(books: Book[]): Promise<Connected["client"]> {
  const server = new FakeContentServer({
    info: { libraries: [myBooks], defaultLibraryId: myBooks.id },
    books: { [myBooks.id]: books },
    matches: { [myBooks.id]: { "title:nothing": [] } },
  });
  const connected = await connectStdio({ pin: "2026-07-28" }, [], { server });
  open.push(connected);
  return connected.client;
}

type Args = { include?: string; limit?: number; cursor?: string; query?: string };

async function call(client: Connected["client"], args: Args) {
  const result = await client.callTool({ name: "calibre_find_books", arguments: args });
  expect(result.isError).toBeFalsy();
  const text = z
    .array(z.object({ text: z.string() }))
    .parse(result.content)
    .map((c) => c.text)
    .join("\n");
  return { text, structured: result.structuredContent };
}

const eric = aBook({ id: 9, title: "Eric", authors: ["Terry Pratchett"] });
const mort = aBook({ id: 7, title: "Mort", authors: ["Terry Pratchett"] });
const sourcery = aBook({ id: 11, title: "Sourcery", authors: ["Terry Pratchett"] });

const NUDGE =
  'For a Field of each of these Books, pass include with up to 3 Fields (e.g. "rating,tags" or "series,pubdate") instead of calling calibre_get_book per Book.';

const cursorOf = (structured: unknown): string => z.object({ next_cursor: z.string() }).parse(structured).next_cursor;

describe("calibre_find_books names include on a page of Books (#678)", () => {
  it("puts the line after the Book lines of a page of 2 Books, once", async () => {
    const found = await call(await connect([eric, mort]), {});
    const { widget_handle } = z.object({ widget_handle: z.string() }).parse(found.structured);
    expect(found.text).toBe(
      [
        "Showing 2 of 2 Books in Library My_Books (offset 0, Books 1–2):",
        "- Book 9: Eric — Terry Pratchett",
        "- Book 7: Mort — Terry Pratchett",
        NUDGE,
        `Widget handle: ${widget_handle}`,
        "This is the last page.",
      ].join("\n"),
    );
  });

  it("keeps the next cursor as the last line", async () => {
    const found = await call(await connect([eric, mort, sourcery]), { limit: 2 });
    expect(found.text).toContain(`\n${NUDGE}\n`);
    expect(found.text.split("\n").at(-1)).toBe(`Next: cursor ${cursorOf(found.structured)}`);
  });

  it("is one line under 200 characters", () => {
    expect(NUDGE).not.toContain("\n");
    expect(NUDGE.length).toBeLessThan(200);
  });

  it("is not in structuredContent", async () => {
    const found = await call(await connect([eric, mort]), {});
    expect(found.text).toContain(NUDGE);
    expect(JSON.stringify(found.structured)).not.toContain("pass include");
  });

  it("is on page 2 of a search without include", async () => {
    const client = await connect([eric, mort, sourcery, aBook({ id: 12, title: "Pyramids" })]);
    const first = await call(client, { limit: 2 });
    const second = await call(client, { cursor: cursorOf(first.structured), limit: 2 });
    expect(second.text).toContain(NUDGE);
  });
});

describe("calibre_find_books does not name include (#678)", () => {
  it.each<[string, Book[], Args]>([
    ["on a page of 1 Book", [mort], {}],
    ["on an empty page", [eric, mort], { query: "title:nothing" }],
    ["on a count", [eric, mort], { limit: 0 }],
    ["on a page with include", [eric, mort], { include: "rating" }],
    ["on a page whose include names only title", [eric, mort], { include: "title" }],
  ])("%s", async (_, books, args) => {
    const found = await call(await connect(books), args);
    expect(found.text).not.toContain("pass include");
  });

  it("on page 2 of a search with include, by Cursor alone", async () => {
    const client = await connect([eric, mort, sourcery, aBook({ id: 12, title: "Pyramids" })]);
    const first = await call(client, { include: "rating", limit: 2 });
    const second = await call(client, { cursor: cursorOf(first.structured), limit: 2 });
    expect(second.text.match(/^- Book /gm)).toHaveLength(2);
    expect(second.text).not.toContain("pass include");
  });
});

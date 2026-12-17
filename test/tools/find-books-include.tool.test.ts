// Tool seam (#677): calibre_find_books shows the Fields `include` names on each Book line, in the text
// and as `fields` in structuredContent, and refuses an include it cannot show.
import { afterEach, describe, expect, it } from "vitest";
import { z } from "zod";
import { UNTRUSTED_FENCE_LEGEND } from "../../src/domain/book-text/untrusted-fence.js";
import type { Book } from "../../src/domain/book/book.js";
import { fenceGaps, toolParityGaps } from "../catalog/channel-parity.js";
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
  });
  const connected = await connectStdio({ pin: "2026-07-28" }, [], { server });
  open.push(connected);
  return connected.client;
}

type Args = { include?: string; sort?: string; limit?: number; cursor?: string; query?: string };

async function call(client: Connected["client"], args: Args) {
  const result = await client.callTool({ name: "calibre_find_books", arguments: args });
  const text = z
    .array(z.object({ text: z.string() }))
    .parse(result.content)
    .map((c) => c.text)
    .join("\n");
  return { text, isError: result.isError ?? false, structured: result.structuredContent };
}

const wireBooks = z.object({
  books: z.array(
    z.object({
      book_id: z.number(),
      sort_key: z.string().nullable(),
      fields: z.record(z.string(), z.string()).optional(),
    }),
  ),
});

/** calibre_find_books over `books`: the text's Book lines, the wire Books, and both channels whole. */
async function find(books: Book[], args: Args) {
  const found = await call(await connect(books), args);
  expect(found.isError).toBe(false);
  return {
    ...found,
    lines: found.text.split("\n").filter((line) => line.startsWith("- Book ")),
    books: wireBooks.parse(found.structured).books,
  };
}

const full = (over: Partial<Book> = {}): Book =>
  aBook({
    id: 7,
    title: "Mort",
    authors: ["Terry Pratchett"],
    series: { name: "Discworld", index: 4 },
    rating: 4,
    published: "1987-11-12T00:00:00+00:00",
    added: "2026-11-26T09:15:30+00:00",
    lastModified: "2026-12-01T18:02:11+00:00",
    publisher: "Gollancz",
    tags: ["fantasy", "humour"],
    languages: ["eng", "ukr"],
    ...over,
  });

const LINE = "- Book 7: Mort — Terry Pratchett";

describe("calibre_find_books include (#677)", () => {
  it("shows the named Fields after the title and authors, labelled and in the order named, in both channels", async () => {
    const found = await find([full()], { include: "tags,rating,series" });
    expect(found.lines).toEqual([`${LINE} — tags fantasy, humour — rating 4 of 5 stars — series Discworld [4]`]);
    expect(found.books).toEqual([
      {
        book_id: 7,
        sort_key: null,
        fields: { tags: "fantasy, humour", rating: "4 of 5 stars", series: "Discworld [4]" },
      },
    ]);
    expect(Object.keys(found.books[0]?.fields ?? {})).toEqual(["tags", "rating", "series"]);
    expect(toolParityGaps("calibre_find_books", found.structured, found.text)).toEqual([]);
  });

  it.each([
    ["series", "Discworld [4]"],
    ["rating", "4 of 5 stars"],
    ["pubdate", "1987-11-12"],
    ["timestamp", "2026-11-26T09:15:30+00:00"],
    ["last_modified", "2026-12-01T18:02:11+00:00"],
    ["publisher", "Gollancz"],
    ["tags", "fantasy, humour"],
    ["languages", "eng, ukr"],
  ])("shows %s as %s", async (name, shown) => {
    const found = await find([full()], { include: name });
    expect(found.lines).toEqual([`${LINE} — ${name} ${shown}`]);
    expect(found.books[0]?.fields).toEqual({ [name]: shown });
  });

  it.each([
    ["series", "no series", { series: undefined }],
    ["rating", "not rated", { rating: 0 }],
    ["pubdate", "no date", { published: undefined }],
    ["timestamp", "no date", { added: "" }],
    ["last_modified", "no date", { lastModified: "" }],
    ["publisher", "no value", { publisher: undefined }],
    ["tags", "no value", { tags: [] }],
    ["languages", "no value", { languages: [] }],
  ])("shows a Book with no %s as %s", async (name, shown, none: { [K in keyof Book]?: Book[K] | undefined }) => {
    const book = Object.assign(full(), none);
    const found = await find([book], { include: name });
    expect(found.lines).toEqual([`${LINE} — ${name} ${shown}`]);
    expect(found.books[0]?.fields).toEqual({ [name]: shown });
  });

  it("shows each Book its own values", async () => {
    const eric = full({ id: 9, title: "Eric", rating: 3 });
    const found = await find([full(), eric], { include: "rating", sort: "title" });
    expect(found.books).toEqual(
      expect.arrayContaining([
        { book_id: 7, sort_key: null, fields: { rating: "4 of 5 stars" } },
        { book_id: 9, sort_key: null, fields: { rating: "3 of 5 stars" } },
      ]),
    );
  });

  it("cuts a tags list over 100 characters at 100", async () => {
    const tags = Array.from({ length: 15 }, (_, i) => `topic-${String(i + 1).padStart(2, "0")}`);
    const shown =
      "topic-01, topic-02, topic-03, topic-04, topic-05, topic-06, topic-07, topic-08, topic-09, topic-10,…";
    const found = await find([full({ tags })], { include: "tags" });
    expect(found.lines).toEqual([`${LINE} — tags ${shown}`]);
    expect(found.books[0]?.fields).toEqual({ tags: shown });
  });

  it("fences a publisher of 201 characters in both channels, with the legend", async () => {
    const found = await find([full({ publisher: "p".repeat(201) })], { include: "publisher" });
    const nonce = /\[untrusted ([0-9a-f]{8,})\]/.exec(found.text)?.[1] ?? "no fence";
    const fenced = `[untrusted ${nonce}]\n${"p".repeat(99)}…\n[/untrusted ${nonce}]`;
    expect(found.text).toContain(`${UNTRUSTED_FENCE_LEGEND}\n${LINE} — publisher ${fenced}\n`);
    expect(found.books[0]?.fields).toEqual({ publisher: fenced });
    expect(fenceGaps(found.structured, found.text)).toEqual([]);
  });

  it("gives a page without include exactly as before, with no fields", async () => {
    const found = await call(await connect([full()]), {});
    const { widget_handle, ...rest } = z.looseObject({ widget_handle: z.string() }).parse(found.structured);
    expect(found.text).toBe(
      [
        "Showing 1 of 1 Book in Library My_Books (offset 0, Books 1–1):",
        LINE,
        `Widget handle: ${widget_handle}`,
        "This is the last page.",
      ].join("\n"),
    );
    expect(rest).toEqual({
      library_id: "My_Books",
      query: "",
      total: 1,
      sort: "title",
      offset: 0,
      books: [{ book_id: 7, title: "Mort", authors: ["Terry Pratchett"], sort_key: null }],
      next_cursor: null,
      hints: [],
      sent_query: null,
    });
  });

  it("gives a page whose include names only title as one without", async () => {
    const found = await find([full()], { include: "title" });
    expect(found.lines).toEqual([LINE]);
    expect(found.books).toEqual([{ book_id: 7, sort_key: null }]);
  });

  it("offers the Cover board for the page", async () => {
    const found = await find([full()], { include: "rating" });
    expect(found.structured).toMatchObject({ widget_handle: expect.any(String) });
    expect(found.text).toContain("\nWidget handle: ");
  });

  it("gives the count alone for limit 0", async () => {
    const found = await call(await connect([full()]), { include: "rating", limit: 0 });
    expect(found.text).toBe("1 Book in Library My_Books. None listed for limit 0: pass a limit above 0 to list them.");
  });
});

describe("calibre_find_books include beside sort (#677)", () => {
  it("shows a Field named in both once, labelled where include puts it, and keeps its sort_key", async () => {
    const found = await find([full()], { sort: "-rating", include: "tags,rating" });
    expect(found.lines).toEqual([`${LINE} — tags fantasy, humour — rating 4 of 5 stars`]);
    expect(found.books).toEqual([
      { book_id: 7, sort_key: "4 of 5 stars", fields: { tags: "fantasy, humour", rating: "4 of 5 stars" } },
    ]);
    expect(toolParityGaps("calibre_find_books", found.structured, found.text)).toEqual([]);
  });

  it("shows the date added once for sort newest with include timestamp", async () => {
    const found = await find([full()], { sort: "newest", include: "timestamp" });
    expect(found.lines).toEqual([`${LINE} — timestamp 2026-11-26T09:15:30+00:00`]);
    expect(found.books[0]?.sort_key).toBe("2026-11-26T09:15:30+00:00");
  });

  it("shows the sorted-by Field before the Fields of include when it is not one of them", async () => {
    const found = await find([full()], { sort: "-rating", include: "publisher" });
    expect(found.lines).toEqual([`${LINE} — 4 of 5 stars — publisher Gollancz`]);
  });

  it("still shows the sorted-by Field when include names only a later Field of the Sort", async () => {
    const found = await find([full()], { sort: "-rating,publisher", include: "publisher" });
    expect(found.lines).toEqual([`${LINE} — 4 of 5 stars — publisher Gollancz`]);
  });
});

describe("calibre_find_books refuses an include (#677)", () => {
  const VALID = "series, rating, pubdate, timestamp, last_modified, publisher, tags, languages";

  it.each([
    [
      "rating,tags,series,publisher",
      'The include "rating,tags,series,publisher" names more than 3 Fields. Keep the 3 that matter most, e.g. "rating,tags,series".',
    ],
    [
      "rating,,tags",
      `The include "rating,,tags" has an empty name. Write Calibre lookup names separated by commas, e.g. "rating,tags". Valid names: ${VALID}.`,
    ],
    [
      "identifiers",
      'The include "identifiers" names identifiers, which a Book line does not show. Take it out: calibre_get_book gives it for one Book.',
    ],
    [
      "rating,Formats",
      'The include "rating,Formats" names formats, which a Book line does not show. Take it out: calibre_get_book gives it for one Book.',
    ],
    [
      "size",
      'The include "size" names size, which a Book line does not show. Take it out: calibre_get_book gives it for one Book.',
    ],
    [
      "cover",
      'The include "cover" names cover, which a Book line does not show. Take it out: calibre_get_book gives it for one Book.',
    ],
    [
      "#shelf",
      `The include "#shelf" names #shelf, which is not a custom column of this Library. Valid names: ${VALID}. This Library has no custom column a Book line can show.`,
    ],
    ["comments", `The include "comments" names comments, which is not a Field include takes. Valid names: ${VALID}.`],
    [
      "rating,stars",
      `The include "rating,stars" names stars, which is not a Field include takes. Valid names: ${VALID}.`,
    ],
  ])("%s", async (include, message) => {
    const found = await call(await connect([full()]), { include });
    expect(found).toMatchObject({ isError: true, text: `[invalid_input] ${message}` });
  });
});

const twoBooks = () => [full(), full({ id: 9, title: "Eric", rating: 3 })];

describe("calibre_find_books include and the Cursor (#677)", () => {
  const nextCursor = z.object({ next_cursor: z.string() });

  async function firstPage(client: Connected["client"]): Promise<string> {
    const first = await call(client, { include: "rating", limit: 1 });
    return nextCursor.parse(first.structured).next_cursor;
  }

  it("shows the same Fields on page 2 by Cursor", async () => {
    const client = await connect(twoBooks());
    const second = await call(client, { cursor: await firstPage(client), limit: 1 });
    expect(second.isError).toBe(false);
    const page = wireBooks.parse(second.structured).books;
    expect(page).toHaveLength(1);
    expect(Object.keys(page[0]?.fields ?? {})).toEqual(["rating"]);
  });

  it("refuses another include with the Cursor, naming include beside query and sort", async () => {
    const client = await connect(twoBooks());
    const refused = await call(client, { cursor: await firstPage(client), include: "tags", limit: 1 });
    expect(refused).toMatchObject({
      isError: true,
      text: "[invalid_cursor] This cursor continues a different search (another include). Pass only the cursor, or the same query, sort, include and library_id it came from, or search again without one.",
    });
  });

  it("names include beside query and sort when the call repeats another query and another include", async () => {
    const client = await connect(twoBooks());
    const cursor = await firstPage(client);
    const refused = await call(client, { cursor, query: "title:other", include: "tags", limit: 1 });
    expect(refused).toMatchObject({
      isError: true,
      text: "[invalid_cursor] This cursor continues a different search (another query, sort, include or library_id). Pass only the cursor, or the same query, sort, include and library_id it came from, or search again without one.",
    });
  });

  it("refuses another query with the Cursor as it did before", async () => {
    const client = await connect(twoBooks());
    const refused = await call(client, { cursor: await firstPage(client), query: "title:other", limit: 1 });
    expect(refused).toMatchObject({
      isError: true,
      text: "[invalid_cursor] This cursor continues a different search (another query, sort or library_id). Pass only the cursor, or the same query, sort and library_id it came from, or search again without one.",
    });
  });
});

async function listed() {
  const tools = (await (await connect([])).listTools()).tools;
  return tools.find((t) => t.name === "calibre_find_books");
}

describe("calibre_find_books include in tools/list (#677)", () => {
  it("names include in one sentence of the description", async () => {
    expect((await listed())?.description).toContain('include shows up to 3 Fields on each Book ("rating,tags").');
  });

  it("says what the parameter takes", async () => {
    expect((await listed())?.inputSchema.properties?.["include"]).toEqual({
      type: "string",
      description:
        "Up to 3 Fields to show on each Book, comma-separated as in sort: series, rating, pubdate, timestamp, " +
        "last_modified, publisher, tags, languages. With a cursor, omit it or repeat it.",
    });
  });

  it("declares fields as an optional object of strings on a Book", async () => {
    const output = z
      .object({
        properties: z.object({
          books: z.object({
            items: z.object({ properties: z.record(z.string(), z.unknown()), required: z.array(z.string()) }),
          }),
        }),
      })
      .parse((await listed())?.outputSchema);
    const { properties, required } = output.properties.books.items;
    expect(properties["fields"]).toMatchObject({ type: "object", additionalProperties: { type: "string" } });
    expect(required).not.toContain("fields");
  });
});

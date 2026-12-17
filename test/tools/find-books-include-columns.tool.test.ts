// Tool seam (#679): calibre_find_books shows a custom column `include` names on each Book line, in the
// text and as `fields` in structuredContent, by the column's datatype, and refuses one it cannot show.
import { afterEach, describe, expect, it } from "vitest";
import { z } from "zod";
import { UNTRUSTED_FENCE_LEGEND } from "../../src/domain/book-text/untrusted-fence.js";
import type { Book, CustomField } from "../../src/domain/book/book.js";
import type { CustomColumn } from "../../src/domain/library/custom-column.js";
import { fenceGaps, toolParityGaps } from "../catalog/channel-parity.js";
import { aBook, aLibrary } from "../fakes/builders.js";
import { FakeContentServer } from "../fakes/fake-content-server.js";
import { connectStdio, type Connected } from "../helpers.js";

const open: Connected[] = [];
afterEach(async () => {
  await Promise.all(open.splice(0).map((c) => c.close()));
});

const myBooks = aLibrary({ id: "My_Books", name: "My Books" });

/** One column of each datatype, with the value the Book holds. */
const FIELDS: CustomField[] = [
  { key: "#shelf", name: "Shelf", datatype: "text", value: "Living room" },
  { key: "#readers", name: "Readers", datatype: "text", value: ["Ana", "Bo"], separator: "," },
  { key: "#saga", name: "Saga", datatype: "series", value: "Death", index: 1 },
  { key: "#status", name: "Status", datatype: "enumeration", value: "reading" },
  { key: "#pages", name: "Pages", datatype: "int", value: 320 },
  { key: "#price", name: "Price", datatype: "float", value: 9.5 },
  { key: "#mine", name: "My rating", datatype: "rating", value: 3 },
  { key: "#owned", name: "Owned", datatype: "bool", value: true },
  { key: "#read", name: "Read on", datatype: "datetime", value: "2026-03-04T22:00:00+00:00" },
  { key: "#who", name: "Who", datatype: "composite", value: "Pratchett, T." },
  { key: "#summary", name: "Summary", datatype: "comments", value: "<p>long</p>", interpretAs: "html" },
];

const COLUMNS: CustomColumn[] = FIELDS.map(({ key, name, datatype }) => ({ key, name, datatype }));

async function connect(books: Book[], columns: CustomColumn[] = COLUMNS): Promise<Connected["client"]> {
  const server = new FakeContentServer({
    info: { libraries: [myBooks], defaultLibraryId: myBooks.id },
    books: { [myBooks.id]: books },
    customColumns: { [myBooks.id]: columns },
  });
  const connected = await connectStdio({ pin: "2026-07-28" }, [], { server });
  open.push(connected);
  return connected.client;
}

type Args = { include?: string; sort?: string; limit?: number; cursor?: string };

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

const mort = (customFields: CustomField[] = FIELDS): Book =>
  aBook({ id: 7, title: "Mort", authors: ["Terry Pratchett"], rating: 4, customFields });

const LINE = "- Book 7: Mort — Terry Pratchett";

const withValue = (key: string, value: CustomField["value"]): CustomField[] =>
  FIELDS.map((field) => {
    if (field.key !== key) return field;
    const { index: _index, ...column } = field;
    return { ...column, value };
  });

describe("calibre_find_books include with a custom column (#679)", () => {
  it.each([
    ["#shelf", "Living room"],
    ["#readers", "Ana, Bo"],
    ["#saga", "Death [1]"],
    ["#status", "reading"],
    ["#pages", "320"],
    ["#price", "9.5"],
    ["#mine", "3 of 5 stars"],
    ["#owned", "yes"],
    ["#read", "2026-03-05"],
    ["#who", "Pratchett, T."],
  ])("shows %s as %s", async (name, shown) => {
    const found = await find([mort()], { include: name });
    expect(found.lines).toEqual([`${LINE} — ${name} ${shown}`]);
    expect(found.books[0]?.fields).toEqual({ [name]: shown });
  });

  it.each([
    ["#shelf", "no value", null],
    ["#readers", "no value", []],
    ["#saga", "no series", null],
    ["#status", "no value", null],
    ["#pages", "no value", null],
    ["#price", "no value", null],
    ["#mine", "not rated", 0],
    ["#owned", "no value", null],
    ["#read", "no date", null],
    ["#who", "no value", ""],
  ])("shows a Book with no %s as %s", async (name, shown, value: CustomField["value"]) => {
    const found = await find([mort(withValue(name, value))], { include: name });
    expect(found.lines).toEqual([`${LINE} — ${name} ${shown}`]);
    expect(found.books[0]?.fields).toEqual({ [name]: shown });
  });

  it("shows a column named in another letter case under its lookup name", async () => {
    const found = await find([mort()], { include: "#Shelf" });
    expect(found.lines).toEqual([`${LINE} — #shelf Living room`]);
  });

  it("shows columns beside standard Fields in the order named, in both channels", async () => {
    const found = await find([mort()], { include: "#mine,rating,#shelf" });
    expect(found.lines).toEqual([`${LINE} — #mine 3 of 5 stars — rating 4 of 5 stars — #shelf Living room`]);
    expect(Object.keys(found.books[0]?.fields ?? {})).toEqual(["#mine", "rating", "#shelf"]);
    expect(toolParityGaps("calibre_find_books", found.structured, found.text)).toEqual([]);
  });

  it("shows each Book its own value", async () => {
    const eric = aBook({ id: 9, title: "Eric", customFields: withValue("#shelf", "Attic") });
    const found = await find([mort(), eric], { include: "#shelf" });
    expect(found.books).toEqual(
      expect.arrayContaining([
        { book_id: 7, sort_key: null, fields: { "#shelf": "Living room" } },
        { book_id: 9, sort_key: null, fields: { "#shelf": "Attic" } },
      ]),
    );
  });

  it("cuts a value over 100 characters at 100", async () => {
    const found = await find([mort(withValue("#shelf", "s".repeat(150)))], { include: "#shelf" });
    const shown = `${"s".repeat(99)}…`;
    expect(found.lines).toEqual([`${LINE} — #shelf ${shown}`]);
    expect(found.books[0]?.fields).toEqual({ "#shelf": shown });
  });

  it("fences a value of 201 characters in both channels, with the legend", async () => {
    const found = await find([mort(withValue("#shelf", "s".repeat(201)))], { include: "#shelf" });
    const nonce = /\[untrusted ([0-9a-f]{8,})\]/.exec(found.text)?.[1] ?? "no fence";
    const fenced = `[untrusted ${nonce}]\n${"s".repeat(99)}…\n[/untrusted ${nonce}]`;
    expect(found.text).toContain(`${UNTRUSTED_FENCE_LEGEND}\n${LINE} — #shelf ${fenced}\n`);
    expect(found.books[0]?.fields).toEqual({ "#shelf": fenced });
    expect(fenceGaps(found.structured, found.text)).toEqual([]);
  });

  it("shows a column named in both sort and include once, labelled, and keeps its sort_key", async () => {
    const found = await find([mort()], { sort: "-#mine", include: "#shelf,#mine" });
    expect(found.lines).toEqual([`${LINE} — #shelf Living room — #mine 3 of 5 stars`]);
    expect(found.books).toEqual([
      { book_id: 7, sort_key: "3 of 5 stars", fields: { "#shelf": "Living room", "#mine": "3 of 5 stars" } },
    ]);
  });

  it("shows the column on page 2 by Cursor", async () => {
    const eric = aBook({ id: 9, title: "Eric", customFields: FIELDS });
    const client = await connect([mort(), eric]);
    const first = await call(client, { include: "#shelf", limit: 1 });
    const { next_cursor } = z.object({ next_cursor: z.string() }).parse(first.structured);
    const second = await call(client, { cursor: next_cursor, limit: 1 });
    expect(wireBooks.parse(second.structured).books.map((book) => book.fields)).toEqual([{ "#shelf": "Living room" }]);
  });
});

// The Cursor's include was checked when it was issued, so a column can change before page 2.
describe("calibre_find_books include with a column changed since the Cursor (#679)", () => {
  const without = FIELDS.filter((field) => field.key !== "#shelf");
  const longText: CustomField = { key: "#shelf", name: "Shelf", datatype: "comments", value: "<p>long</p>" };

  it.each<[string, CustomField[]]>([
    ["deleted", without],
    ["turned into long text", [...without, longText]],
  ])("leaves a column %s off page 2 and shows the other Fields", async (_title, now) => {
    const eric = aBook({ id: 9, title: "Eric", customFields: FIELDS });
    const first = await call(await connect([mort(), eric]), { include: "#shelf,#mine", limit: 1 });
    const { next_cursor } = z.object({ next_cursor: z.string() }).parse(first.structured);
    const books = [mort(now), aBook({ id: 9, title: "Eric", customFields: now })];
    const second = await call(await connect(books), { cursor: next_cursor, limit: 1 });
    expect(wireBooks.parse(second.structured).books.map((book) => book.fields)).toEqual([{ "#mine": "3 of 5 stars" }]);
  });
});

describe("calibre_find_books refuses a custom column in include (#679)", () => {
  const VALID = "series, rating, pubdate, timestamp, last_modified, publisher, tags, languages, comments";

  it.each([
    [
      "rating,#Summary",
      'The include "rating,#Summary" names #summary, a long text column, which a Book line does not show. Take it out: calibre_get_book gives it for one Book.',
    ],
    [
      "#nope",
      `The include "#nope" names #nope, which is not a custom column of this Library. Valid names: ${VALID}, #shelf, #readers, #saga, #status, #pages, #price, #mine, #owned, #read, #who.`,
    ],
  ])("%s", async (include, message) => {
    const found = await call(await connect([mort()]), { include });
    expect(found).toMatchObject({ isError: true, text: `[invalid_input] ${message}` });
  });

  it.each<[string, CustomColumn[]]>([
    ["no custom column", []],
    ["only a long-text column", [{ key: "#summary", name: "Summary", datatype: "comments" }]],
  ])("says so for a Library with %s", async (_title, columns) => {
    const found = await call(await connect([], columns), { include: "#nope" });
    expect(found).toMatchObject({
      isError: true,
      text: `[invalid_input] The include "#nope" names #nope, which is not a custom column of this Library. Valid names: ${VALID}. This Library has no custom column a Book line can show.`,
    });
  });
});

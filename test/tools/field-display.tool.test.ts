// Tool seam (#429): a value of each Calibre datatype shows the same in calibre_get_book's Field line
// and in calibre_find_books' sort key, text and structuredContent alike. The Books are read by the
// real adapter from the Test library recordings (custom columns on Books 3, 8 and 12, none on 4 and
// 9); a FakeContentServer holds them, as no sorted page of them is recorded.
import { afterEach, describe, expect, it } from "vitest";
import { z } from "zod";
import { createContentServer } from "../../src/adapters/content-server/content-server.js";
import type { Book } from "../../src/domain/book/book.js";
import { parityGaps } from "../catalog/channel-parity.js";
import { aLibrary } from "../fakes/builders.js";
import { aBook } from "../fakes/builders.js";
import { FakeContentServer } from "../fakes/fake-content-server.js";
import { startReplayServer, type ReplayServer } from "../fakes/replay-server.js";
import { connectStdio, fakeSettings, type Connected } from "../helpers.js";

const open: Connected[] = [];
const replays: ReplayServer[] = [];
afterEach(async () => {
  await Promise.all(open.splice(0).map((c) => c.close()));
  await Promise.all(replays.splice(0).map((r) => r.close()));
});

const LIBRARY = "test-library";

const textOf = (result: { content: unknown }): string =>
  z
    .array(z.object({ type: z.string(), text: z.string().optional() }))
    .parse(result.content)
    .map((c) => c.text ?? "")
    .join("\n");

/** Test library Books `ids` as the real adapter reads them from the recordings. */
async function recordedBooks(ids: readonly number[]): Promise<Book[]> {
  const replay = await startReplayServer();
  replays.push(replay);
  const server = createContentServer({ ...fakeSettings, serverUrl: replay.url });
  const books = await Promise.all(ids.map((id) => server.book(LIBRARY, id)));
  return books.map((found) => {
    if (!found.ok || found.value === undefined) throw new Error("a Test library Book is not recorded");
    return found.value;
  });
}

/** An MCP client over the Test library Books 3, 4, 8, 9 and 12. */
async function connect(): Promise<Connected["client"]> {
  const books = await recordedBooks([3, 4, 8, 9, 12]);
  const server = new FakeContentServer({
    info: { libraries: [aLibrary({ id: LIBRARY, name: "Test library" })], defaultLibraryId: LIBRARY },
    books: { [LIBRARY]: books },
  });
  const connected = await connectStdio({ pin: "2026-07-28" }, [], { server });
  open.push(connected);
  return connected.client;
}

const getBook = (client: Connected["client"], id: number) =>
  client.callTool({ name: "calibre_get_book", arguments: { book_id: id, library_id: LIBRARY } });

const findBooks = (client: Connected["client"], sort: string) =>
  client.callTool({ name: "calibre_find_books", arguments: { sort, library_id: LIBRARY } });

const sortKeys = z.object({ books: z.array(z.object({ book_id: z.number(), sort_key: z.string().nullable() })) });

describe("a custom date shows as its day in both Read tools (#429)", () => {
  it("shows Book 12's #read as 2026-03-01 in calibre_get_book and as its calibre_find_books sort key", async () => {
    const client = await connect();
    const book = await getBook(client, 12);
    const text = textOf(book);
    expect(text.split("\n")).toContain("Read (#read): 2026-03-01");
    expect(book.structuredContent).toMatchObject({
      book: { custom_fields: expect.arrayContaining([{ key: "#read", name: "Read", value: "2026-03-01" }]) },
    });
    expect(parityGaps(book.structuredContent, text)).toEqual([]);

    const page = await findBooks(client, "#read");
    expect(sortKeys.parse(page.structuredContent).books).toContainEqual({ book_id: 12, sort_key: "2026-03-01" });
    expect(textOf(page)).toMatch(/^- Book 12: .* — 2026-03-01$/m);
  });
});

/** The line of Book `id` in a page of calibre_find_books. */
const bookLine = (text: string, id: number): string | undefined =>
  text.split("\n").find((line) => line.startsWith(`- Book ${id}: `));

describe("each Calibre datatype shows one way in both Read tools (#429)", () => {
  it.each([
    { datatype: "text", id: 3, sort: "#shelf", field: "Shelf (#shelf)", shown: "Detective shelf" },
    { datatype: "enumeration", id: 8, sort: "#status", field: "Status (#status)", shown: "reading" },
    {
      datatype: "composite",
      id: 12,
      sort: "#label",
      field: "Label (#label)",
      shown: "Discrete Mathematics: An Open Introduction (to read)",
    },
    { datatype: "int", id: 3, sort: "#progress", field: "Progress (#progress)", shown: "307" },
    { datatype: "float", id: 8, sort: "#price", field: "Price (#price)", shown: "4.5" },
    { datatype: "bool", id: 8, sort: "#owned", field: "Owned (#owned)", shown: "no" },
    { datatype: "rating", id: 3, sort: "#my_rating", field: "My rating (#my_rating)", shown: "4.5 of 5 stars" },
    { datatype: "series", id: 8, sort: "#reading_list", field: "Reading list (#reading_list)", shown: "Classics [2]" },
    { datatype: "datetime", id: 3, sort: "#read", field: "Read (#read)", shown: "2026-01-15" },
    { datatype: "series (standard)", id: 3, sort: "series", field: "Series", shown: "Sherlock Holmes [1]" },
    { datatype: "rating (standard)", id: 8, sort: "rating", field: "Rating", shown: "5 of 5 stars" },
  ])("shows a $datatype value of Book $id as $shown", async ({ id, sort, field, shown }) => {
    const client = await connect();
    const book = await getBook(client, id);
    expect(textOf(book).split("\n")).toContain(`${field}: ${shown}`);
    expect(parityGaps(book.structuredContent, textOf(book))).toEqual([]);

    const page = await findBooks(client, sort);
    expect(bookLine(textOf(page), id)?.endsWith(` — ${shown}`)).toBe(true);
    expect(sortKeys.parse(page.structuredContent).books).toContainEqual({ book_id: id, sort_key: shown });
    expect(parityGaps(page.structuredContent, textOf(page))).toEqual([]);
  });

  it("shows Book 8's series-like #reading_list as Classics [2], its index beside its name on the wire", async () => {
    const book = await getBook(await connect(), 8);
    expect(book.structuredContent).toMatchObject({
      book: {
        custom_fields: expect.arrayContaining([
          { key: "#reading_list", name: "Reading list", value: "Classics", index: 2 },
        ]),
      },
    });
  });

  it("shows no sort key for a long-text column, which only calibre_get_book shows, inside the fence (#472)", async () => {
    const client = await connect();
    expect(textOf(await getBook(client, 12))).toMatch(/^Review \(#review\):\n\[untrusted [0-9a-f]+\]\n/m);
    const page = await findBooks(client, "#review");
    expect(sortKeys.parse(page.structuredContent).books).toContainEqual({ book_id: 12, sort_key: null });
    expect(bookLine(textOf(page), 12)).toBe("- Book 12: Discrete Mathematics: An Open Introduction — Oscar Levin");
  });

  it("shows Book 4's empty custom values as each tool's words for none", async () => {
    const client = await connect();
    const lines = textOf(await getBook(client, 4)).split("\n");
    expect(lines).toEqual(expect.arrayContaining(["Read (#read): —", "My rating (#my_rating): —"]));
    const page = await findBooks(client, "#read");
    expect(sortKeys.parse(page.structuredContent).books).toContainEqual({ book_id: 4, sort_key: "no date" });
  });
});

/** calibre_get_book on one Book holding `customFields`, over a FakeContentServer. */
async function getOne(customFields: Book["customFields"]) {
  const book = aBook({ title: "Shelved", customFields });
  const server = new FakeContentServer({
    info: { libraries: [aLibrary({ id: LIBRARY })], defaultLibraryId: LIBRARY },
    books: { [LIBRARY]: [book] },
  });
  const connected = await connectStdio({ pin: "2026-07-28" }, [], { server });
  open.push(connected);
  const result = await getBook(connected.client, book.id);
  return { result, lines: textOf(result).split("\n") };
}

describe("calibre_get_book shows a value the table counts as none like an empty one (#429)", () => {
  it("shows a custom rating of 0 stars as a dash and null, as the Book's own Rating", async () => {
    const { result, lines } = await getOne([{ key: "#my_rating", name: "My rating", datatype: "rating", value: 0 }]);
    expect(lines).toContain("My rating (#my_rating): —");
    expect(result.structuredContent).toMatchObject({
      book: { custom_fields: [{ key: "#my_rating", name: "My rating", value: null }] },
    });
  });

  it("shows an empty composite value as a dash, carrying Calibre's empty string", async () => {
    const { result, lines } = await getOne([{ key: "#label", name: "Label", datatype: "composite", value: "" }]);
    expect(lines).toContain("Label (#label): —");
    expect(result.structuredContent).toMatchObject({
      book: { custom_fields: [{ key: "#label", name: "Label", value: "" }] },
    });
  });
});

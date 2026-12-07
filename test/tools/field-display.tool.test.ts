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

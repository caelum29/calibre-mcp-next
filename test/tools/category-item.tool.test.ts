// Tool seam (#240, ADR-0037): calibre_rename_category_item and calibre_remove_category_item through the
// in-memory MCP client over a FakeContentServer. Both ask for a Confirmation bound to the ids of the
// Books that carry the item, as a form or in-band; when other Books carry it by then, nothing is
// written and a new Preview comes back. Every fact is in the text too (ADR-0010).
import type { ElicitResult } from "@modelcontextprotocol/client";
import { afterEach, describe, expect, it } from "vitest";
import { z } from "zod";
import { sentExpressionLine } from "../../src/domain/book/sent-expression.js";
import type { JsonObject } from "../../src/domain/kernel/json.js";
import { parityGaps } from "../catalog/channel-parity.js";
import { aBook, aLibrary } from "../fakes/builders.js";
import { FakeContentServer } from "../fakes/fake-content-server.js";
import { connectStdio, fakeSettings, type Connected, type Mode } from "../helpers.js";

const open: Connected[] = [];
afterEach(async () => {
  await Promise.all(open.splice(0).map((c) => c.close()));
});

const RENAME = "calibre_rename_category_item";
const REMOVE = "calibre_remove_category_item";
const url = fakeSettings.serverUrl;
const testLibrary = aLibrary({ id: "test-library", name: "test-library" });
const link = (id: number) => `${url}/#book_id=${id}&library_id=test-library&panel=book_details`;
const shelfColumn = (value: string | null) => [{ key: "#shelf", name: "Shelf", datatype: "text" as const, value }];

/** Books 7 and 9 to 12 of a small Library: Fiction on 7, 9 and 11, Fantasy on 11 and 12. */
function smallLibrary(): FakeContentServer {
  return new FakeContentServer({
    url,
    info: { libraries: [testLibrary], defaultLibraryId: testLibrary.id },
    books: {
      [testLibrary.id]: [
        // Calibre gives every Book every custom column of its Library, so the first one tells them.
        aBook({ id: 3, title: "A Study in Scarlet", tags: [], customFields: shelfColumn(null) }),
        aBook({ id: 7, title: "A Christmas Carol", authors: ["Charles Dickens"], tags: ["Fiction", "Christmas"] }),
        aBook({ id: 9, title: "The Time Machine", tags: ["Fiction"], publisher: "Heinemann" }),
        aBook({ id: 10, title: "The Memoirs", tags: ["Short stories"], customFields: shelfColumn("Detective shelf") }),
        aBook({ id: 11, title: "Alice", authors: ["Lewis Carroll"], tags: ["Fiction", "Fantasy"] }),
        aBook({ id: 12, title: "Discrete Mathematics", tags: ["Fantasy"], customFields: shelfColumn(null) }),
      ],
    },
    matches: { [testLibrary.id]: { 'tags:"=Christmas"': [7] } },
  });
}

interface Connection {
  mode?: Mode;
  /** The human's answer to each form; undefined = the client declares no elicitation. */
  answer?: () => ElicitResult | Promise<ElicitResult>;
}

const yes = (): ElicitResult => ({ action: "accept", content: { confirm: true } });

async function connect(server: FakeContentServer, { mode = { pin: "2026-07-28" }, answer }: Connection = {}) {
  const connected = await connectStdio(mode, [], {
    server,
    settings: { ...fakeSettings, writeEnabled: true },
    ...(answer && { clientCapabilities: { elicitation: { form: {} } } }),
  });
  open.push(connected);
  const asked: string[] = [];
  if (answer) {
    connected.client.setRequestHandler("elicitation/create", (request) => {
      asked.push(request.params.message);
      return answer();
    });
  }
  const call = async (name: string, args: JsonObject) => {
    const result = await connected.client.callTool({ name, arguments: args });
    const text = result.content.map((c) => (c.type === "text" ? c.text : "")).join("\n");
    return { isError: result.isError === true, text, data: result.structuredContent ?? {} };
  };
  return { client: connected.client, call, asked };
}

type Call = Awaited<ReturnType<typeof connect>>["call"];

const confirmationOf = (data: unknown): string => z.object({ confirmation: z.string() }).parse(data).confirmation;

/** The in-band Preview of a call, then the call that passes its confirmation. */
async function confirmed(call: Call, name: string, args: JsonObject) {
  const preview = await call(name, args);
  return { preview, applied: await call(name, { ...args, confirmation: confirmationOf(preview.data) }) };
}

/** Each Book's tags, by id. */
async function tagsOf(server: FakeContentServer) {
  const found = await server.bookSummaries(testLibrary.id, [7, 9, 10, 11, 12]);
  return found.ok ? Object.fromEntries(found.value.map(({ id, tags }) => [id, tags])) : found;
}

describe("calibre_rename_category_item", () => {
  it("asks the human with a form, and renames the item on every Book that carries it on their yes", async () => {
    const server = smallLibrary();
    const { call, asked } = await connect(server, { answer: yes });
    const result = await call(RENAME, { field: "tags", item: "fiction", new_name: "Novel" });
    expect(asked).toHaveLength(1);
    expect(asked[0]).toContain('Rename the tags item "Fiction" to "Novel" on 3 Books of Library test-library?');
    expect(asked[0]).toContain(`- Book 7: A Christmas Carol, by Charles Dickens (${link(7)})`);
    expect(result.data).toMatchObject({
      outcome: "renamed",
      library_id: "test-library",
      field: "tags",
      item: "Fiction",
      new_name: "Novel",
      query: null,
      book_count: 3,
      merges_into_book_count: null,
      confirmation: null,
      confirmed_by_reread: false,
    });
    expect(result.text).toContain('Renamed the tags item "Fiction" to "Novel" on 3 Books');
    expect(parityGaps(result.data, result.text)).toEqual([]);
    expect(server.itemChanges).toEqual([
      { libraryId: "test-library", action: "rename", field: "tags", item: "Fiction", newName: "Novel" },
    ]);
    expect(await tagsOf(server)).toMatchObject({ 7: ["Novel", "Christmas"], 9: ["Novel"], 11: ["Novel", "Fantasy"] });
  });

  it.each<[string, Mode]>([
    ["a client without elicitation", { pin: "2026-07-28" }],
    ["a legacy connection, whose capabilities are unknown", "legacy"],
  ])("gives %s the Preview in-band, and renames on the call that passes its confirmation", async (_, mode) => {
    const { call } = await connect(smallLibrary(), { mode });
    const args = { field: "tags", item: "fiction", new_name: "Novel", library_id: "test-library" };
    const { preview, applied } = await confirmed(call, RENAME, args);
    expect(preview.data).toMatchObject({
      outcome: "preview",
      item: "Fiction",
      book_count: 3,
      other_book_count: 0,
      books: [{ book_id: 7, link: link(7) }, { book_id: 9 }, { book_id: 11 }],
      changed_since_preview: false,
      expires_at: "2026-11-30T12:10:00.000Z",
    });
    expect(preview.text).toContain("nothing changed yet");
    expect(parityGaps(preview.data, preview.text)).toEqual([]);
    expect(applied.data).toMatchObject({ outcome: "renamed", book_count: 3 });
  });

  it("says a rename into a name the Library has merges the two, and writes the Library's spelling of it", async () => {
    const server = smallLibrary();
    const { call } = await connect(server);
    const args = { field: "tags", item: "Fiction", new_name: "fantasy" };
    const { preview, applied } = await confirmed(call, RENAME, args);
    expect(preview.data).toMatchObject({ new_name: "Fantasy", merges_into_book_count: 2 });
    expect(preview.text).toContain('2 Books already carry "Fantasy", so this merges the two');
    expect(preview.text).toContain('the link of "Fiction" in Calibre is dropped');
    expect(applied.data).toMatchObject({ outcome: "renamed", new_name: "Fantasy" });
    expect(await tagsOf(server)).toMatchObject({ 7: ["Fantasy", "Christmas"], 9: ["Fantasy"], 11: ["Fantasy"] });
  });

  it("renames only on the Books the query finds", async () => {
    const server = smallLibrary();
    const { call } = await connect(server);
    const args = { field: "tags", item: "Fiction", new_name: "Novel", query: 'tags:"=Christmas"' };
    const { preview, applied } = await confirmed(call, RENAME, args);
    expect(preview.data).toMatchObject({ query: 'tags:"=Christmas"', book_count: 1, other_book_count: 2 });
    expect(preview.text).toContain("2 other Books keep it");
    expect(applied.data).toMatchObject({ outcome: "renamed", book_count: 1 });
    expect(server.itemChanges).toMatchObject([{ query: 'tags:"=Christmas"' }]);
    expect(await tagsOf(server)).toMatchObject({ 7: ["Novel", "Christmas"], 9: ["Fiction"] });
  });

  it("joins a listed Book's authors, in the text and in structuredContent", async () => {
    const book = aBook({ id: 1, title: "Good Omens", authors: ["Terry Pratchett", "Neil Gaiman"], tags: ["Fiction"] });
    const info = { libraries: [testLibrary], defaultLibraryId: testLibrary.id };
    const { call } = await connect(new FakeContentServer({ url, info, books: { [testLibrary.id]: [book] } }));
    const { text, data } = await call(RENAME, { field: "tags", item: "Fiction", new_name: "Novel" });
    expect([text, JSON.stringify(data)]).toEqual([
      expect.stringContaining("Terry Pratchett, Neil Gaiman"),
      expect.stringContaining("Terry Pratchett, Neil Gaiman"),
    ]);
  });

  it("changes the case of an item on every Book, even with a query, and says so", async () => {
    const server = smallLibrary();
    const { call } = await connect(server);
    const args = { field: "tags", item: "Fiction", new_name: "fiction", query: 'tags:"=Christmas"' };
    const { preview, applied } = await confirmed(call, RENAME, args);
    expect(preview.data).toMatchObject({ book_count: 3, query: null });
    expect(preview.text).toContain("the query does not limit it");
    expect(applied.data).toMatchObject({ outcome: "renamed", book_count: 3 });
    expect(await tagsOf(server)).toMatchObject({ 7: ["fiction", "Christmas"], 9: ["fiction"] });
  });

  it("renames a text custom column's value", async () => {
    const { call } = await connect(smallLibrary());
    const args = { field: "#shelf", item: "detective shelf", new_name: "Crime, old" };
    const { applied } = await confirmed(call, RENAME, args);
    const change = { outcome: "renamed", field: "#shelf", item: "Detective shelf", book_count: 1 };
    expect(applied.data).toMatchObject(change);
  });

  it("has nothing to change, and asks nothing, when new_name is the current name", async () => {
    const server = smallLibrary();
    const { call, asked } = await connect(server, { answer: yes });
    const result = await call(RENAME, { field: "tags", item: "fiction", new_name: "Fiction" });
    expect([result.isError, asked, server.itemChanges]).toEqual([false, [], []]);
    expect(result.data).toMatchObject({ outcome: "nothing_to_change", item: "Fiction", confirmation: null });
    expect(result.text).toContain("nothing_to_change");
  });

  it("writes nothing when the human declines", async () => {
    const server = smallLibrary();
    const { call } = await connect(server, { answer: () => ({ action: "decline" }) });
    const result = await call(RENAME, { field: "tags", item: "Fiction", new_name: "Novel" });
    expect(result.data).toMatchObject({ outcome: "declined", field: "tags", item: "Fiction", book_count: 0 });
    expect(result.text).toContain("declined");
    expect(server.itemChanges).toEqual([]);
  });
});

describe("calibre_remove_category_item", () => {
  it("says the trash cannot bring it back, and returns the Books that lost the item", async () => {
    const server = smallLibrary();
    const { call } = await connect(server);
    const { preview, applied } = await confirmed(call, REMOVE, { field: "tags", item: "fiction" });
    expect(preview.text).toContain("Calibre's trash cannot bring it back");
    expect(preview.data).toMatchObject({ outcome: "preview", item: "Fiction", book_count: 3 });
    expect(applied.data).toMatchObject({ outcome: "removed", book_count: 3, book_ids: [7, 9, 11] });
    expect(applied.text).toContain("Books that lost it: 7, 9, 11");
    expect(parityGaps(applied.data, applied.text)).toEqual([]);
    expect(await tagsOf(server)).toMatchObject({ 7: ["Christmas"], 9: [], 11: ["Fantasy"] });
  });

  it("asks the human with a form that says the trash cannot bring it back", async () => {
    const { call, asked } = await connect(smallLibrary(), { answer: yes });
    const result = await call(REMOVE, { field: "publisher", item: "Heinemann" });
    expect(asked[0]).toContain("Calibre's trash cannot bring it back");
    expect(result.data).toMatchObject({ outcome: "removed", book_ids: [9] });
  });

  it("says so when Calibre changed another number of Books than the ids it returns", async () => {
    const server = smallLibrary();
    const { call } = await connect(server);
    const preview = await call(REMOVE, { field: "tags", item: "Fiction" });
    server.answerNextItemChange(4);
    const confirmation = confirmationOf(preview.data);
    const applied = await call(REMOVE, { field: "tags", item: "Fiction", confirmation });
    expect(applied.data).toMatchObject({ book_count: 4, book_ids: [7, 9, 11] });
    expect(applied.text).toContain("Calibre reports 4 Books changed, not the 3 listed");
  });
});

describe("a Confirmation whose Books changed", () => {
  const args = { field: "tags", item: "Fiction" };

  it("writes nothing and gives a new in-band Preview, whose confirmation applies", async () => {
    const server = smallLibrary();
    const { call } = await connect(server);
    const first = await call(REMOVE, args);
    await server.setFields({ libraryId: testLibrary.id, bookId: 12, changes: { tags: ["Fantasy", "Fiction"] } });
    const again = await call(REMOVE, { ...args, confirmation: confirmationOf(first.data) });
    expect(again.isError).toBe(false);
    expect(again.data).toMatchObject({ outcome: "preview", book_count: 4, changed_since_preview: true });
    expect(again.text).toContain("Other Books carry the item now than in the last Preview");
    expect(server.itemChanges).toEqual([]);
    const applied = await call(REMOVE, { ...args, confirmation: confirmationOf(again.data) });
    expect(applied.data).toMatchObject({ book_ids: [7, 9, 11, 12] });
  });

  it("asks the human again with the new Preview", async () => {
    const server = smallLibrary();
    let round = 0;
    const answer = async (): Promise<ElicitResult> => {
      round += 1;
      if (round === 1) {
        await server.setFields({ libraryId: testLibrary.id, bookId: 12, changes: { tags: ["Fiction"] } });
      }
      return yes();
    };
    const { call, asked } = await connect(server, { answer });
    const result = await call(REMOVE, args);
    expect(asked).toHaveLength(2);
    expect(asked[1]).toContain("4 Books");
    expect(result.data).toMatchObject({ outcome: "removed", book_ids: [7, 9, 11, 12] });
  });

  it("still holds after an edit of another Field of a Book", async () => {
    const server = smallLibrary();
    const { call } = await connect(server);
    const first = await call(REMOVE, args);
    await server.setFields({ libraryId: testLibrary.id, bookId: 7, changes: { title: "Carol" } });
    const applied = await call(REMOVE, { ...args, confirmation: confirmationOf(first.data) });
    expect(applied.data).toMatchObject({ outcome: "removed" });
  });

  it("is confirmation_invalid for another item", async () => {
    const server = smallLibrary();
    const { call } = await connect(server);
    const first = await call(REMOVE, args);
    const other = await call(REMOVE, { field: "tags", item: "Fantasy", confirmation: confirmationOf(first.data) });
    expect(other.text).toMatch(/^\[confirmation_invalid\] .*another field, item, query or Library/);
    expect(server.itemChanges).toEqual([]);
  });
});

describe("calls the Category item tools refuse", () => {
  it("is confirmation_invalid for another new_name, in the rename tool's own words", async () => {
    const { call } = await connect(smallLibrary());
    const rename = { field: "tags", item: "Fiction", new_name: "Novel" };
    const { data } = await call(RENAME, rename);
    const other = await call(RENAME, { ...rename, new_name: "Story", confirmation: confirmationOf(data) });
    expect(other.text).toMatch(/^\[confirmation_invalid\] .*another field, item, new_name, query or Library/);
  });

  it("is category_item_not_found, steering to calibre_find_books, when no Book carries the item", async () => {
    const { call } = await connect(smallLibrary());
    const result = await call(RENAME, { field: "tags", item: "Nope", new_name: "Novel" });
    expect(result.isError).toBe(true);
    expect(result.text).toMatch(/^\[category_item_not_found\] .*"Nope".*calibre_find_books/);
  });

  it("is category_item_not_found, naming the other Books, when the query finds none that carries the item", async () => {
    const { call } = await connect(smallLibrary());
    const result = await call(REMOVE, { field: "tags", item: "Fantasy", query: 'tags:"=Christmas"' });
    expect(result.text).toMatch(/^\[category_item_not_found\] .*2 Books.*query/);
  });

  it.each(["rating", "#none"])("is invalid_input for %s, naming the supported Fields", async (field) => {
    const { call } = await connect(smallLibrary());
    const result = await call(REMOVE, { field, item: "x" });
    expect(result.text).toMatch(/^\[invalid_input\] /);
    expect(result.text).toContain("tags, series, publisher, #shelf");
  });

  it("is invalid_input for a new_name that holds the separator, before any search", async () => {
    const server = smallLibrary();
    const { call } = await connect(server);
    const result = await call(RENAME, { field: "tags", item: "Fiction", new_name: "Novel, English" });
    expect(result.text).toMatch(/^\[invalid_input\] .*","/);
    expect(server.searches).toEqual([]);
  });

  it.each([
    ["a template search", "template:abc", "template searches are not allowed"],
    ["parentheses that close outside it", "id:7) or (id:12", "parentheses"],
  ])("is invalid_query for a query with %s, before any search", async (_, query, reason) => {
    const server = smallLibrary();
    const { call } = await connect(server);
    const result = await call(REMOVE, { field: "tags", item: "Fiction", query });
    expect(result.text).toMatch(/^\[invalid_query\] /);
    expect(result.text).toContain(reason);
    expect(server.searches).toEqual([]);
  });

  it("is calibre_too_old, naming 9.18 and calibre_update_books, on a Calibre without the items command", async () => {
    const server = smallLibrary();
    const { call } = await connect(server);
    const preview = await call(REMOVE, { field: "tags", item: "Fiction" });
    server.failNext("changeCategoryItem", { code: "calibre_too_old", retryable: false, url, needed: "9.18" });
    const confirmation = confirmationOf(preview.data);
    const result = await call(REMOVE, { field: "tags", item: "Fiction", confirmation });
    expect(result.text).toMatch(/^\[calibre_too_old\] .*9\.18.*calibre_update_books/);
  });

  it("is server_error with Calibre's own message when Calibre refuses the change", async () => {
    const server = smallLibrary();
    const { call } = await connect(server);
    const preview = await call(REMOVE, { field: "tags", item: "Fiction" });
    const reason = "No item named Fiction found in the field tags";
    server.failNext("changeCategoryItem", { code: "server_error", retryable: false, url, status: 200, reason });
    const confirmation = confirmationOf(preview.data);
    const result = await call(REMOVE, { field: "tags", item: "Fiction", confirmation });
    expect(result.text).toMatch(/^\[server_error\] /);
    expect(result.text).toContain(reason);
  });
});

describe("a change whose answer was lost", () => {
  const lost = { code: "write_unconfirmed", retryable: false, url } as const;

  it.each([
    ["a rename", RENAME, { field: "tags", item: "Fiction", new_name: "Novel" }],
    ["a change of case", RENAME, { field: "tags", item: "Fiction", new_name: "fiction" }],
    ["a remove", REMOVE, { field: "tags", item: "Fiction" }],
  ])("is confirmed by one read after %s", async (_, name, args) => {
    const server = smallLibrary();
    const { call } = await connect(server);
    const preview = await call(name, args);
    server.failNext("changeCategoryItem", lost, { afterApplying: true });
    const applied = await call(name, { ...args, confirmation: confirmationOf(preview.data) });
    expect(applied.data).toMatchObject({ book_count: 3, confirmation: null, confirmed_by_reread: true });
    expect(applied.text).toContain("Calibre's answer was lost");
    expect(server.itemChanges).toHaveLength(1);
  });

  it.each([
    ["a rename", RENAME, { field: "tags", item: "Fiction", new_name: "Novel" }],
    ["a change of case", RENAME, { field: "tags", item: "Fiction", new_name: "fiction" }],
    ["a remove", REMOVE, { field: "tags", item: "Fiction" }],
  ])("is write_unconfirmed when the read still finds the item as it was after %s", async (_, name, args) => {
    const server = smallLibrary();
    const { call } = await connect(server);
    const preview = await call(name, args);
    server.failNext("changeCategoryItem", lost);
    const result = await call(name, { ...args, confirmation: confirmationOf(preview.data) });
    expect(result.text).toMatch(/^\[write_unconfirmed\] .*3 Books/);
  });
});

describe("the Category item tools in tools/list", () => {
  it("are listed only with the Write gate on, destructive and closed-world", async () => {
    const { client } = await connect(smallLibrary());
    const { tools } = await client.listTools();
    for (const name of [RENAME, REMOVE]) {
      const annotations = tools.find((tool) => tool.name === name)?.annotations;
      expect(annotations).toMatchObject({ readOnlyHint: false, destructiveHint: true, openWorldHint: false });
    }
    const off = await connectStdio({ pin: "2026-07-28" }, [], { server: smallLibrary() });
    open.push(off);
    const names = (await off.client.listTools()).tools.map((tool) => tool.name);
    expect(names.filter((name) => name.endsWith("_category_item"))).toEqual([]);
  });
});

describe("the Search hints of a Category item query (#639)", () => {
  const query = "genre:x or tags:python";
  const hint = "`genre:` is not a Field this server can see";

  /** The small Library, where the unknown `genre:` word leaves Book 7 of Fiction. */
  function hintedLibrary(): FakeContentServer {
    return new FakeContentServer({
      url,
      info: { libraries: [testLibrary], defaultLibraryId: testLibrary.id },
      books: { [testLibrary.id]: [aBook({ id: 7, tags: ["Fiction"] }), aBook({ id: 9, tags: ["Fiction"] })] },
      matches: { [testLibrary.id]: { [`tags:"=Fiction" and (${query})`]: [7] } },
    });
  }

  it.each([
    { name: RENAME, args: { field: "tags", item: "Fiction", new_name: "Novel", query } },
    { name: REMOVE, args: { field: "tags", item: "Fiction", query } },
  ])("$name puts them in the Preview's text and structuredContent, not in the result of the yes", async (tool) => {
    const { call } = await connect(hintedLibrary());

    const { preview, applied } = await confirmed(call, tool.name, tool.args);

    expect(preview.data).toMatchObject({ hints: [expect.stringContaining(hint)] });
    expect(preview.text).toContain(hint);
    expect(parityGaps(preview.data, preview.text)).toEqual([]);
    expect(applied.isError).toBe(false);
    expect(applied.data).not.toHaveProperty("hints");
    expect(applied.text).not.toContain(hint);
  });

  it("asks the human with a form that shows them", async () => {
    const { call, asked } = await connect(hintedLibrary(), { answer: yes });

    await call(RENAME, { field: "tags", item: "Fiction", new_name: "Novel", query });

    expect(asked[0]).toContain(hint);
  });

  it("adds them to category_item_not_found when the query finds none of the item's Books", async () => {
    const { call } = await connect(hintedLibrary());

    const result = await call(REMOVE, { field: "tags", item: "Fiction", query: "genre:y" });

    expect(result.text).toMatch(/^\[category_item_not_found\] /);
    expect(result.text).toContain(hint);
  });
});

describe("a Category item query with regex parentheses (#647, ADR-0042)", () => {
  const query = String.raw`tags:"~^scanned \(no text\)$"`;
  const sent = String.raw`tags:"~^scanned \\(no text\\)$"`;
  const line = sentExpressionLine(query, sent);
  const rename = { name: RENAME, args: { field: "tags", item: "Fiction", new_name: "Novel", query } };
  const remove = { name: REMOVE, args: { field: "tags", item: "Fiction", query } };

  /** Book 7 of the two Fiction Books is scanned, and only the sent expression finds it. */
  function scannedLibrary(): FakeContentServer {
    return new FakeContentServer({
      url,
      info: { libraries: [testLibrary], defaultLibraryId: testLibrary.id },
      books: { [testLibrary.id]: [aBook({ id: 7, tags: ["Fiction"] }), aBook({ id: 9, tags: ["Fiction"] })] },
      matches: { [testLibrary.id]: { [sent]: [7], [`tags:"=Fiction" and (${sent})`]: [7] } },
    });
  }

  it.each([rename, remove])(
    "$name names what was sent in the Preview's text, and keeps the query as written",
    async (tool) => {
      const server = scannedLibrary();
      const { call } = await connect(server);

      const { preview, applied } = await confirmed(call, tool.name, tool.args);

      expect(preview.data).toMatchObject({ outcome: "preview", query, book_count: 1, other_book_count: 1 });
      expect(preview.data).not.toHaveProperty("sent_query");
      expect(preview.text).toContain(`the query "${query}"`);
      expect(preview.text.split("\n")).toContain(line);
      expect(parityGaps(preview.data, preview.text)).toEqual([]);
      expect(applied.data).toMatchObject({ query, book_count: 1 });
      expect(applied.text).toContain(`the query "${query}"`);
      expect(server.itemChanges).toMatchObject([{ query: sent }]);
    },
  );

  it.each([rename, remove])("$name shows the line in the form the human answers", async (tool) => {
    const { call, asked } = await connect(scannedLibrary(), { answer: yes });

    await call(tool.name, tool.args);

    expect(asked[0]?.split("\n")).toContain(line);
  });

  it.each([rename, remove])("$name has no such line when the query goes as written", async (tool) => {
    const { call } = await connect(smallLibrary());

    const preview = await call(tool.name, { ...tool.args, query: 'tags:"=Christmas"' });

    expect(preview.data).toMatchObject({ outcome: "preview" });
    expect(preview.text).not.toContain("to Calibre as");
  });
});

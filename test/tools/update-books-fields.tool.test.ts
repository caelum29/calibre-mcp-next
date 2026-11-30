// Tool seam (#246): calibre_update_books takes Fields under calibre_update_book's wire names through
// the in-memory MCP client over a FakeContentServer. Each Book's structuredContent lists the Fields
// that change for it in `changed`, tags among them; title, identifiers and series_index are refused
// with a steer to calibre_update_book; a tags replace warns that it drops every other tag.
import { afterEach, describe, expect, it } from "vitest";
import { z } from "zod";
import type { Book } from "../../src/domain/book/book.js";
import type { JsonObject } from "../../src/domain/kernel/json.js";
import { aBook, aLibrary } from "../fakes/builders.js";
import { FakeContentServer } from "../fakes/fake-content-server.js";
import { connectStdio, fakeSettings, type Connected } from "../helpers.js";

const open: Connected[] = [];
afterEach(async () => {
  await Promise.all(open.splice(0).map((c) => c.close()));
});

const LIB = "test-library";

const book = (id: number, over: Partial<Book> = {}): Book =>
  aBook({
    id,
    title: `Title ${id}`,
    tags: ["keep"],
    customFields: [{ key: "#shelf", name: "Shelf", datatype: "text", value: null }],
    ...over,
  });

/** Books 1 to 3, Book 2 already published by O'Reilly. */
const shelf = () =>
  new FakeContentServer({
    info: { libraries: [aLibrary({ id: LIB, name: LIB })], defaultLibraryId: LIB },
    books: { [LIB]: [book(1), book(2, { publisher: "O'Reilly" }), book(3)] },
  });

async function connect(server: FakeContentServer, answer?: { action: "accept"; content: { confirm: boolean } }) {
  const connected = await connectStdio({ pin: "2026-07-28" }, [], {
    server,
    settings: { ...fakeSettings, writeEnabled: true },
    ...(answer && { clientCapabilities: { elicitation: { form: {} } } }),
  });
  open.push(connected);
  const asked: string[] = [];
  if (answer) {
    connected.client.setRequestHandler("elicitation/create", (request) => {
      asked.push(request.params.message);
      return answer;
    });
  }
  return { client: connected.client, asked };
}

const textOf = (result: { content: { type: string; text?: string }[] }): string =>
  result.content.map((c) => (c.type === "text" ? (c.text ?? "") : "")).join("\n");

const update = (client: Connected["client"], args: JsonObject) =>
  client.callTool({ name: "calibre_update_books", arguments: { library_id: LIB, ...args } });

const publisher = { book_ids: [1, 2, 3], publisher: "O'Reilly" };

describe("calibre_update_books with Fields", () => {
  it("lists each changing Book's Fields in changed, and Book 2 as unchanged (example 1)", async () => {
    const { client } = await connect(shelf());
    expect((await update(client, publisher)).structuredContent).toMatchObject({
      outcome: "preview",
      books: [
        { book_id: 1, outcome: "changes", changed: [{ field: "publisher", before: null, after: "O'Reilly" }] },
        { book_id: 3, changed: [{ field: "publisher" }] },
      ],
      unchanged: [2],
    });
  });

  it("sets publisher on the confirmed Books, in-band", async () => {
    const server = shelf();
    const { client } = await connect(server);
    const preview = await update(client, publisher);
    const { confirmation } = z.object({ confirmation: z.string() }).parse(preview.structuredContent);
    const applied = await update(client, { ...publisher, confirmation });
    expect(applied.structuredContent).toMatchObject({
      outcome: "updated",
      applied: [1, 3],
      books: [{ book_id: 1, outcome: "applied", changed: [{ field: "publisher", after: "O'Reilly" }] }, {}, {}],
    });
    const found = await server.book(LIB, 3);
    expect(found.ok && found.value?.publisher).toBe("O'Reilly");
  });

  it("puts a tag change in changed too, as the tags Field", async () => {
    const { client } = await connect(shelf());
    expect((await update(client, { book_ids: [1], add_tags: ["x"] })).structuredContent).toMatchObject({
      books: [{ book_id: 1, changed: [{ field: "tags", before: ["keep"], after: ["keep", "x"] }] }],
    });
  });

  it("shows each Field's change in the in-band text", async () => {
    const { client } = await connect(shelf());
    expect(textOf(await update(client, publisher))).toContain(`- Book 1: publisher null → "O'Reilly"`);
  });

  it("shows each Field's change in the form the human answers", async () => {
    const { client, asked } = await connect(shelf(), { action: "accept", content: { confirm: true } });
    await update(client, publisher);
    expect(asked[0]).toContain(`publisher null → "O'Reilly"`);
  });

  it("refuses title with invalid_input steering to calibre_update_book, nothing written (example 2)", async () => {
    const server = shelf();
    const { client } = await connect(server);
    const result = await update(client, { book_ids: [1, 2], title: "X" });
    expect([result.isError, textOf(result).includes("calibre_update_book "), server.writes]).toEqual([true, true, []]);
  });

  it("refuses tags with add_tags with invalid_input, nothing written (example 3)", async () => {
    const server = shelf();
    const { client } = await connect(server);
    const result = await update(client, { book_ids: [1], tags: ["a"], add_tags: ["b"] });
    expect([result.isError, server.writes]).toEqual([true, []]);
  });

  it("warns that a tags replace drops every other tag", async () => {
    const { client } = await connect(shelf());
    expect(textOf(await update(client, { book_ids: [1], tags: ["new"] }))).toContain("drops every other tag");
  });

  it("names a custom column the Library lacks and the ones it has", async () => {
    const { client } = await connect(shelf());
    const text = textOf(await update(client, { book_ids: [1], custom_fields: { "#genre": "SF" } }));
    expect(["#genre", "#shelf", "calibre_get_book"].every((word) => text.includes(word))).toBe(true);
  });

  it("takes pubdate, rating and languages as calibre_update_book does, numbers as strings too", async () => {
    const { client } = await connect(shelf());
    const result = await update(client, { book_ids: [1], pubdate: "2020", rating: "4", languages: ["ukr"] });
    expect(result.structuredContent).toMatchObject({
      books: [
        {
          changed: [
            { field: "rating", after: 4 },
            { field: "pubdate", after: "2020-01-01" },
            { field: "languages", after: ["ukr"] },
          ],
        },
      ],
    });
  });
});

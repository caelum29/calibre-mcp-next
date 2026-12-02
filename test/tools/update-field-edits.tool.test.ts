// Tool seam (#278): calibre_update_book and calibre_update_books run the Field edit rules before
// anything is read, through the in-memory MCP client over a FakeContentServer. A refused call never
// reaches the Content Server (every call to it would fail), both tools give one text per refusal,
// and the calibre_update_books Confirmation signs the normalised change.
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
const OTHER = "work";

function shelf(libraries: string[] = [LIB]): FakeContentServer {
  return new FakeContentServer({
    info: { libraries: libraries.map((id) => aLibrary({ id, name: id })), defaultLibraryId: LIB },
    books: {
      [LIB]: [
        aBook({ id: 1, title: "One", tags: ["keep"], rating: 2, published: "1999-03-03T00:00:00+00:00" }),
        aBook({ id: 2, title: "Two" }),
      ],
    },
  });
}

async function connect(server: FakeContentServer): Promise<Connected["client"]> {
  const connected = await connectStdio({ pin: "2026-07-28" }, [], {
    server,
    settings: { ...fakeSettings, writeEnabled: true },
  });
  open.push(connected);
  return connected.client;
}

const textOf = (result: { content: { type: string; text?: string }[] }): string =>
  result.content.map((c) => (c.type === "text" ? (c.text ?? "") : "")).join("\n");

const updateBook = (client: Connected["client"], args: JsonObject) =>
  client.callTool({ name: "calibre_update_book", arguments: { book_id: 1, library_id: LIB, ...args } });

const updateBooks = (client: Connected["client"], args: JsonObject) =>
  client.callTool({ name: "calibre_update_books", arguments: { book_ids: [1, 2], library_id: LIB, ...args } });

const TOOLS = [
  ["calibre_update_book", updateBook],
  ["calibre_update_books", updateBooks],
] as const;

/** Calls `tool` with every Content Server call failing, so a call that reaches it cannot be refused as invalid_input. */
async function refusedOffline(tool: (typeof TOOLS)[number][1], args: JsonObject) {
  const server = shelf();
  const client = await connect(server);
  server.failWith({ code: "unreachable", retryable: true, url: "http://localhost:8080" });
  const result = await tool(client, args);
  return { isError: result.isError, text: textOf(result), writes: server.writes.length };
}

const refusalHead = (text: string): string => text.split(" ")[0] ?? "";

describe.each(TOOLS)("%s refuses a Field edit before any Content Server call", (_name, tool) => {
  it.each(["2020-13", "garbage", "May 2020", "05/06/2020", "2021-02-29"])("pubdate %j", async (pubdate) => {
    const refused = await refusedOffline(tool, { pubdate });
    expect([refused.isError, refusalHead(refused.text), refused.writes]).toEqual([true, "[invalid_input]", 0]);
    expect(refused.text).toContain(`pubdate "${pubdate}"`);
  });

  it("rating 3.3", async () => {
    const refused = await refusedOffline(tool, { rating: 3.3 });
    expect([refused.isError, refused.writes]).toEqual([true, 0]);
    expect(refused.text).toContain("rating 3.3");
  });

  it("an author entry with an ampersand, naming authors", async () => {
    const refused = await refusedOffline(tool, { authors: ["Smith & Jones"] });
    expect([refused.isError, refused.writes]).toEqual([true, 0]);
    expect(refused.text).toContain('authors entries hold "&"');
  });

  it("a tag with a comma, without saying Calibre splits it", async () => {
    const refused = await refusedOffline(tool, { tags: ["a,b"] });
    expect([refused.isError, refused.writes]).toEqual([true, 0]);
    expect(refused.text).toContain('"a,b" as "a;b"');
    expect(refused.text).not.toContain("split");
  });
});

describe("both update tools give one text per Field refusal", () => {
  it.each<[string, JsonObject]>([
    ["comma_in_tag", { tags: ["a,b"] }],
    ["ampersand_in_author", { authors: ["Smith & Jones"] }],
    ["malformed_pubdate", { pubdate: "garbage" }],
    ["rating_off_half_step", { rating: 3.3 }],
  ])("%s", async (_reason, args) => {
    const one = await refusedOffline(updateBook, args);
    const many = await refusedOffline(updateBooks, args);
    expect([one.text, refusalHead(one.text)]).toEqual([many.text, "[invalid_input]"]);
  });
});

describe("calibre_update_book with Field edits", () => {
  it.each([
    ["", ""],
    ["2020", "2020-01-01"],
    ["2020-5", "2020-05-01"],
    ["2020-05-17", "2020-05-17"],
    ["2020-05-17T10:00:00Z", "2020-05-17T10:00:00Z"],
  ])("writes pubdate %j as %j", async (pubdate, written) => {
    const server = shelf();
    const client = await connect(server);
    const result = await updateBook(client, { pubdate });
    expect([result.isError ?? false, server.writes.map((w) => w.changes)]).toEqual([false, [{ pubdate: written }]]);
  });

  it.each<[number | string, number]>([
    [0, 0],
    [3.5, 3.5],
    ["4.5", 4.5],
    [5, 5],
  ])("writes rating %j as %j stars", async (rating, written) => {
    const server = shelf();
    const client = await connect(server);
    await updateBook(client, { rating });
    expect(server.writes.map((w) => w.changes)).toEqual([{ rating: written }]);
  });

  it("writes tags trimmed, without empty entries, one per name in the spelling first given", async () => {
    const server = shelf();
    const client = await connect(server);
    await updateBook(client, { tags: [" Python ", "python", ""] });
    expect(server.writes.map((w) => w.changes)).toEqual([{ tags: ["Python"] }]);
  });

  it("refuses a malformed pubdate before choosing a Library, while two are served and none is named", async () => {
    const client = await connect(shelf([LIB, OTHER]));
    const result = await client.callTool({
      name: "calibre_update_book",
      arguments: { book_id: 1, pubdate: "garbage" },
    });
    expect(textOf(result)).toContain('[invalid_input] pubdate "garbage"');
  });
});

describe("calibre_update_books with Field edits", () => {
  it.each(["", "2020", "2020-5", "2020-05-17", "2020-05-17T10:00:00Z"])("previews pubdate %j", async (pubdate) => {
    const result = await updateBooks(await connect(shelf()), { pubdate });
    expect(result.structuredContent).toMatchObject({ outcome: "preview" });
  });

  it.each([0, 3.5, "4.5", 5])("previews rating %j", async (rating) => {
    const result = await updateBooks(await connect(shelf()), { rating });
    expect(result.structuredContent).toMatchObject({ outcome: "preview" });
  });

  it("previews a bare year as its first day and takes the token for that day, one digest for both", async () => {
    const server = shelf();
    const client = await connect(server);
    const preview = await updateBooks(client, { pubdate: "2020" });
    expect(preview.structuredContent).toMatchObject({
      books: [{ book_id: 1, changed: [{ field: "pubdate", after: "2020-01-01" }] }, { book_id: 2 }],
    });
    const { confirmation } = z.object({ confirmation: z.string() }).parse(preview.structuredContent);
    const applied = await updateBooks(client, { pubdate: "2020-01-01", confirmation });
    expect(applied.structuredContent).toMatchObject({ outcome: "updated", applied: [1, 2] });
  });
});

describe("Field edit rules, review follow-ups (#278)", () => {
  it("calibre_update_books refuses a malformed pubdate before choosing a Library, while two are served and none is named", async () => {
    const client = await connect(shelf([LIB, OTHER]));
    const result = await client.callTool({
      name: "calibre_update_books",
      arguments: { book_ids: [1], pubdate: "garbage" },
    });
    expect(textOf(result)).toContain('[invalid_input] pubdate "garbage"');
  });

  it.each(TOOLS)("%s refuses a tags list of only empty entries, Deviation 1 b on #316", async (_name, tool) => {
    const refused = await refusedOffline(tool, { tags: ["", "  "] });
    expect([refused.isError, refusalHead(refused.text), refused.writes]).toEqual([true, "[invalid_input]", 0]);
    expect(refused.text).toContain("Pass [] to clear");
  });

  it("calibre_update_book still clears the tags for []", async () => {
    const server = shelf();
    const client = await connect(server);
    await updateBook(client, { tags: [] });
    expect(server.writes.map((w) => w.changes)).toEqual([{ tags: [] }]);
  });
});

describe.each(TOOLS)("%s with languages (#283)", (_name, tool) => {
  it.each(["Engish", "ger", "und"])(
    "refuses %j with invalid_input naming languages, no Content Server call",
    async (entry) => {
      const refused = await refusedOffline(tool, { languages: [entry] });
      expect([refused.isError, refusalHead(refused.text), refused.writes]).toEqual([true, "[invalid_input]", 0]);
      expect(refused.text).toContain(
        `languages entries are not languages Calibre stores, and it would drop them: "${entry}"`,
      );
    },
  );

  it("names deu for ger", async () => {
    const refused = await refusedOffline(tool, { languages: ["ger"] });
    expect(refused.text).toContain('use "deu"');
  });
});

describe("calibre_update_books with languages by name (#283)", () => {
  it("previews Ukrainian as ukr and takes the token for ukr, one digest for both", async () => {
    const client = await connect(shelf());
    const preview = await updateBooks(client, { languages: ["Ukrainian"] });
    expect(preview.structuredContent).toMatchObject({
      books: [{ book_id: 1, changed: [{ field: "languages", after: ["ukr"] }] }, { book_id: 2 }],
    });
    const { confirmation } = z.object({ confirmation: z.string() }).parse(preview.structuredContent);
    const applied = await updateBooks(client, { languages: ["ukr"], confirmation });
    expect(applied.structuredContent).toMatchObject({ outcome: "updated", applied: [1, 2] });
  });
});

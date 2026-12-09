// Tool seam: calibre_find_duplicates' structuredContent through the MCP client (#490): a value a
// Book, a fact or the selection lacks is left out rather than null, and each refusal says why.
import { afterEach, describe, expect, it } from "vitest";
import { z } from "zod";
import { encodeDuplicateCursor } from "../../src/domain/curation/duplicate-cursor.js";
import { aBook, aLibrary } from "../fakes/builders.js";
import { FakeContentServer } from "../fakes/fake-content-server.js";
import { connectStdio, type Connected } from "../helpers.js";

// #509: an ISBN query reaches Calibre as both forms of the ISBN (ADR-0042).
const ISBN_SENT = "(identifiers:isbn:9780132350884 or identifiers:isbn:0132350882)";
const myBooks = aLibrary({ id: "My_Books", name: "My Books" });
const open: Connected[] = [];
afterEach(async () => {
  await Promise.all(open.splice(0).map((c) => c.close()));
});

/** A pair of Duplicates: Book 1 with an ISBN and a date, Book 2 with neither. */
const pair = () =>
  new FakeContentServer({
    info: { libraries: [myBooks], defaultLibraryId: myBooks.id },
    books: {
      [myBooks.id]: [
        aBook({ id: 1, title: "Go", identifiers: { isbn: "9780132350884" }, published: "2019-06-01T00:00:00+00:00" }),
        aBook({ id: 2, title: "Go" }),
      ],
    },
    matches: { [myBooks.id]: { 'tags:"go"': [2], [ISBN_SENT]: [1] } },
  });

async function call(args: Record<string, string | number[]>) {
  const connected = await connectStdio({ pin: "2026-07-28" }, [], { server: pair() });
  open.push(connected);
  return connected.client.callTool({ name: "calibre_find_duplicates", arguments: args });
}

const textOf = (result: { content: { type: string; text?: string }[] }): string =>
  result.content.map((c) => c.text ?? "").join("\n");

// Optional, never nullable: a null the tool sent instead of leaving a key out fails the parse.
const wireShape = z.object({
  query: z.string().optional(),
  sent_query: z.string().optional(),
  book_ids: z.array(z.number()).optional(),
  groups: z.array(
    z.object({
      books: z.array(z.object({ isbn: z.string().optional(), published: z.string().optional() })),
      shared: z.array(z.object({ fact: z.string(), value: z.string().optional() })),
      differ: z.array(z.object({ fact: z.string(), value: z.string().optional() })),
    }),
  ),
});

/** The selection a call's structuredContent names. */
async function selectionOf(args: Record<string, string | number[]>) {
  const { query, sent_query: sent, book_ids: bookIds } = wireShape.parse((await call(args)).structuredContent);
  return { query, sent, bookIds };
}

describe("calibre_find_duplicates structuredContent", () => {
  it("leaves out the ISBN and date a Book lacks, and the value a fact has none of", async () => {
    const { groups } = wireShape.parse((await call({})).structuredContent);
    expect(groups[0]?.books).toEqual([{ isbn: "9780132350884", published: "2019-06-01" }, {}]);
    expect(groups[0]?.shared.find((fact) => fact.fact === "same_authors")).toEqual({ fact: "same_authors" });
    expect(groups[0]?.differ.find((fact) => fact.fact === "both_have_format")?.value).toBe("EPUB");
  });

  it("names the selection by the one argument that made it", async () => {
    const none = { query: undefined, sent: undefined, bookIds: undefined };
    expect(await selectionOf({})).toEqual(none);
    expect(await selectionOf({ query: 'tags:"go"' })).toEqual({ ...none, query: 'tags:"go"' });
    expect(await selectionOf({ book_ids: [2] })).toEqual({ ...none, bookIds: [2] });
    expect(await selectionOf({ query: "isbn:0132350882" })).toEqual({
      ...none,
      query: "isbn:0132350882",
      sent: ISBN_SENT,
    });
  });
});

describe("calibre_find_duplicates refusals", () => {
  it("says why it refused a Cursor of another run, both selections, or an unknown Library", async () => {
    const cursor = encodeDuplicateCursor({ libraryId: myBooks.id, query: "", bookIds: [], after: 1 });
    expect(textOf(await call({ cursor, book_ids: [2] }))).toContain(
      "[invalid_cursor] This cursor continues a different run",
    );
    expect(textOf(await call({ query: "tags:x", book_ids: [2] }))).toContain(
      "[invalid_input] The call names Books both by query and by book_ids.",
    );
    expect(textOf(await call({ library_id: "Nope" }))).toMatch(/^\[library_not_found\] /);
  });
});

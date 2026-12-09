// Tool seam: what calibre_check_metadata's text and structuredContent say over a FakeContentServer
// (#456): the header, an issue line with its ready change, the capped and not-found lines, and the
// refusals. The mutation run showed the recorded Test library, with no ISBN-10, left these open.
import { afterEach, describe, expect, it } from "vitest";
import type { Settings } from "../../src/app/ports/runtime.js";
import type { Book } from "../../src/domain/book/book.js";
import { encodeCheckCursor } from "../../src/domain/curation/check-cursor.js";
import { MAX_CHECKED_BOOKS } from "../../src/domain/curation/check-run.js";
import type { JsonObject } from "../../src/domain/kernel/json.js";
import { toolParityGaps } from "../catalog/channel-parity.js";
import { aBook, aLibrary } from "../fakes/builders.js";
import { FakeContentServer } from "../fakes/fake-content-server.js";
import { ISBN_CHECKS } from "../fakes/field-shelf.js";
import { connectStdio, fakeSettings, type Connected } from "../helpers.js";

const open: Connected[] = [];
afterEach(async () => {
  await Promise.all(open.splice(0).map((c) => c.close()));
});

const myBooks = aLibrary({ id: "My_Books", name: "My Books" });

async function call(books: Book[], args: JsonObject, settings: Settings = fakeSettings) {
  const server = new FakeContentServer({
    info: { libraries: [myBooks], defaultLibraryId: myBooks.id },
    books: { [myBooks.id]: books },
    matches: { [myBooks.id]: { 'tags:"python"': books.slice(0, 1).map((b) => b.id) } },
  });
  const connected = await connectStdio({ pin: "2026-07-28" }, [], { server, settings });
  open.push(connected);
  const result = await connected.client.callTool({
    name: "calibre_check_metadata",
    // #458: these bare Books fail the checks of plain Fields too, so a new run asks for the ISBN ones
    arguments: args["cursor"] === undefined ? { checks: ISBN_CHECKS, ...args } : args,
  });
  const text = result.content.map((c) => (c.type === "text" ? c.text : "")).join("\n");
  return { result, text, lines: text.split("\n") };
}

describe("calibre_check_metadata's text", () => {
  it("shows an isbn_not_13 line with its fix and the call that applies it, in both channels", async () => {
    const book = aBook({ title: "Clean Code", identifiers: { isbn: "0132350882" } });
    const { result, text, lines } = await call([book], { checks: ["isbn_not_13"] });
    expect(lines).toContain(
      `- Book ${book.id}: Clean Code — isbn_not_13 (warn): ISBN "0132350882" is stored as ISBN-10. ` +
        `Fix: Store it as the ISBN-13 9780132350884. Apply: calibre_update_book with book_id ${book.id}, ` +
        'identifiers {"isbn":"9780132350884"}.',
    );
    expect(result.structuredContent).toMatchObject({
      issues: [{ fix: { tool: "calibre_update_book", changes: { identifiers: { isbn: "9780132350884" } } } }],
    });
    expect(toolParityGaps("calibre_check_metadata", result.structuredContent, text)).toEqual([]);
  });

  it("shows an advice-only line without a call to apply", async () => {
    const book = aBook({ title: "Typo", identifiers: { isbn: "0132350883" } });
    const { lines } = await call([book], { checks: ["isbn_invalid"] });
    expect(lines).toContain(
      `- Book ${book.id}: Typo — isbn_invalid (warn): ISBN "0132350883" fails its checksum. ` +
        "Fix: Check the ISBN printed in the Book's text (a typo, an X typed as 0) and set the right one.",
    );
  });

  it("opens with what was checked, the counts and where the page starts", async () => {
    const books = [aBook(), aBook(), aBook({ identifiers: { isbn: "9780132350884" } })];
    const { lines } = await call(books, { limit: 1 });
    expect(lines.slice(0, 3)).toEqual([
      "Checked 3 of 3 Books matched by the whole Library in Library My_Books: 2 issues.",
      "Counts: no_isbn 2, isbn_invalid 0, isbn_not_13 0.",
      "Showing 1 of 2 issues from offset 0:",
    ]);
  });

  it("says one Book and one issue in the singular, and names the query", async () => {
    const { lines } = await call([aBook(), aBook()], { query: 'tags:"python"' });
    expect(lines[0]).toBe('Checked 1 of 1 Book matched by query tags:"python" in Library My_Books: 1 issue.');
  });

  it("names the book_ids, and the ones no Book has", async () => {
    const book = aBook({ id: 7, identifiers: { isbn: "9780132350884" } });
    const { result, text, lines } = await call([book], { book_ids: [999, 7, 998] });
    expect(lines).toEqual([
      "Checked 1 of 3 Books matched by book_ids 7, 998, 999 in Library My_Books: 0 issues.",
      "Counts: no_isbn 0, isbn_invalid 0, isbn_not_13 0.",
      "No Book has book_ids 998, 999.",
      "Writes are off, so calibre_update_book is not listed: apply a fix in Calibre, or ask the user to set CALIBRE_MCP_ENABLE_WRITE=1 and restart this server.",
    ]);
    expect(toolParityGaps("calibre_check_metadata", result.structuredContent, text)).toEqual([]);
  });

  it("adds no line about writes with the Write gate on", async () => {
    const book = aBook({ id: 7, identifiers: { isbn: "9780132350884" } });
    const { lines } = await call([book], { book_ids: [7] }, { ...fakeSettings, writeEnabled: true });
    expect(lines).toEqual([
      "Checked 1 of 1 Book matched by book_ids 7 in Library My_Books: 0 issues.",
      "Counts: no_isbn 0, isbn_invalid 0, isbn_not_13 0.",
    ]);
  });

  it("says a capped run read only the first Books, and how to narrow it", async () => {
    const books = Array.from({ length: MAX_CHECKED_BOOKS + 1 }, () => aBook());
    const { lines } = await call(books, { limit: 1 });
    expect(lines).toContain(
      `Capped: only the first ${MAX_CHECKED_BOOKS} of the ${MAX_CHECKED_BOOKS + 1} Books were read and checked. Narrow the run with query or book_ids to check the rest.`,
    );
  });
});

describe("calibre_check_metadata's refusals", () => {
  it("asks for one selection when the call names both", async () => {
    const { result, text } = await call([aBook()], { query: "tags:x", book_ids: [1] });
    expect(result.isError).toBe(true);
    expect(text).toBe(
      "[invalid_input] The call names Books both by query and by book_ids. Name them one way: pass query, or book_ids alone.",
    );
  });

  it("says a Cursor continues another run", async () => {
    const cursor = encodeCheckCursor({ libraryId: "My_Books", query: "", bookIds: [], checks: ["no_isbn"], offset: 1 });
    const { text } = await call([aBook()], { cursor, checks: ["isbn_invalid"] });
    expect(text).toMatch(/^\[invalid_cursor\] This cursor continues a different check run \(another query, book_ids/);
  });

  it("says a Cursor was not issued by this server", async () => {
    const { text } = await call([aBook()], { cursor: "garbage" });
    expect(text).toMatch(/^\[invalid_cursor\] This cursor was not issued by this server/);
  });

  it("answers an unknown Library with the shared text", async () => {
    const { text } = await call([aBook()], { library_id: "Nope" });
    expect(text).toMatch(/^\[library_not_found\] .*Nope/);
  });
});
